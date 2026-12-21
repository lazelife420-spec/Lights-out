package com.lightsout.companion

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Menu
import android.view.MenuItem
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONArray

/**
 * Thin WebView wrapper around the Lights Out desktop companion page.
 *
 * The desktop app serves the companion over plain HTTP on the LAN
 * (http://PC-IP:58732/?host=PC-IP%3A58732#k=PHONE_KEY; older desktops used ?t=TOKEN). A browser can't install that as a standalone
 * PWA because it isn't a secure context, but a native WebView is not subject to
 * that restriction — it simply loads the URL. The pairing token is persisted by
 * the companion page itself in localStorage (DOM storage is enabled below), so
 * after the first connect the saved URL works even without the token query.
 *
 * 5. **Connection and WebView Failsafes**:
 *   - **Successful Load Preference Protection**: The app now only persists the pairing URL in preferences on a successful load (`onPageFinished` with no errors), preventing broken URLs or offline hosts from corrupting the pairing configuration.
 *   - **Infinite Loop Cooldown**: Added a cooldown tracking registry (`failedConnections`). If a connection to a specific IP fails (due to firewalls, sleep modes, or network blocks), that IP is locked out from automatic reconnection attempts for 30 seconds to prevent battery drain and infinite reconnection loops. Clicking the card manually clears this cooldown.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var connecting: View
    private lateinit var connectingDetail: TextView
    private lateinit var setup: View
    private lateinit var urlInput: EditText
    private var lastRequestedUrl: String? = null
    private var mainFrameLoadFailed = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private val loadTimeout = Runnable {
        if (!mainFrameLoadFailed && connecting.visibility == View.VISIBLE) {
            handleLoadFailure(lastRequestedUrl, "Connection timed out")
        }
    }

    // Auto-discovery properties
    private var udpSocket: java.net.DatagramSocket? = null
    private var udpThread: Thread? = null
    @Volatile private var isListening = false

    private lateinit var autoDetectCard: View
    private lateinit var detectedPcName: TextView
    private lateinit var btnAutoConnect: Button
    private var lastDiscoveredIp: String? = null

    // Failsafe map tracking failed connection attempts per host IP with timestamp to prevent reconnect loops
    private val failedConnections = mutableMapOf<String, Long>()

    // Bounds subnet-scan-based reconnect attempts (see handleLoadFailure) to
    // one per cooldown window, so a wrong/revoked token -- which will keep
    // failing no matter which host answers -- can't turn into a busy loop.
    private var lastScanAttemptAt = 0L

    // Bumped on every user/system-driven navigation (showWeb, showSetup) and
    // on onPause. A subnet scan captures the current value before it starts;
    // if the value has moved on by the time the scan's async callback fires,
    // the scan result is stale -- either the user has since navigated away
    // manually (e.g. opened "Change PC / URL" while a scan from an earlier
    // failure was still running) or the Activity has backgrounded -- and
    // must not be allowed to yank the screen back or touch paused UI state.
    // SubnetScanner itself is untouched here (no early-exit for in-flight
    // probes) -- this guard only prevents the stale result from being acted
    // on once it arrives, which is the correctness bug; cutting the scan
    // short early is a separate efficiency concern for another pass.
    private var scanGeneration = 0

    private val prefs by lazy { getSharedPreferences("lightsout", MODE_PRIVATE) }

    // Scanner returns the pairing URL; persist it and connect.
    private val scanLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK) {
            val url = CompanionUrlNormalizer.normalize(result.data?.getStringExtra(ScannerActivity.EXTRA_URL))
            if (url != null) {
                showWeb(url)
            } else {
                Toast.makeText(this, R.string.invalid_url, Toast.LENGTH_LONG).show()
            }
        }
    }

    private val cameraPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) launchScanner()
        else Toast.makeText(this, R.string.camera_needed, Toast.LENGTH_LONG).show()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        // Edge-to-edge (targetSdk 36): keep the PC page and setup form clear of the
        // system bars, cutout and keyboard (adjustResize no longer resizes the window).
        SystemBarInsets.contentRoot(this)?.let { SystemBarInsets.pad(it, includeIme = true) }
        supportActionBar?.title = "PC controls"
        supportActionBar?.setDisplayHomeAsUpEnabled(true)

        webView = findViewById(R.id.webview)
        connecting = findViewById(R.id.connecting)
        connectingDetail = findViewById(R.id.connecting_detail)
        setup = findViewById(R.id.setup)
        urlInput = findViewById(R.id.url_input)
        val connectBtn = findViewById<Button>(R.id.connect_button)
        val scanBtn = findViewById<Button>(R.id.scan_button)
        findViewById<Button>(R.id.connecting_change_pc).setOnClickListener {
            showSetup(lastRequestedUrl ?: prefs.getString(KEY_URL, null))
        }

        // Auto-detect UI hooks
        autoDetectCard = findViewById(R.id.auto_detect_card)
        detectedPcName = findViewById(R.id.detected_pc_name)
        btnAutoConnect = findViewById(R.id.btn_auto_connect)

        btnAutoConnect.setOnClickListener {
            val ip = lastDiscoveredIp
            if (ip != null) {
                failedConnections.remove(ip) // Clear any failed state on manual user intent
                urlInput.setText("http://$ip:${CompanionUrlNormalizer.DEFAULT_PORT}")
                urlInput.requestFocus()
                urlInput.setSelection(urlInput.text?.length ?: 0)
                Toast.makeText(this, "PC IP pre-filled. Enter your pairing code.", Toast.LENGTH_SHORT).show()
                autoDetectCard.visibility = View.GONE
            }
        }

        scanBtn.setOnClickListener {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED
            ) {
                launchScanner()
            } else {
                cameraPermLauncher.launch(Manifest.permission.CAMERA)
            }
        }

        // Allow inspecting the page from desktop Chrome via chrome://inspect over
        // (wireless) adb in debug builds only.
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        configureWebView(webView)

        connectBtn.setOnClickListener {
            val url = CompanionUrlNormalizer.normalize(urlInput.text?.toString())
            if (url == null) {
                Toast.makeText(this, R.string.invalid_url, Toast.LENGTH_LONG).show()
            } else {
                showWeb(url)
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.visibility == View.VISIBLE && webView.canGoBack()) {
                    webView.goBack()
                } else if (connecting.visibility == View.VISIBLE) {
                    showSetup(lastRequestedUrl ?: prefs.getString(KEY_URL, null))
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        val saved = CompanionUrlNormalizer.normalize(prefs.getString(KEY_URL, null))
        if (saved != null) showWeb(saved) else showSetup(null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(target: WebView) {
        with(target.settings) {
            javaScriptEnabled = true
            // The companion remembers its pairing token in localStorage.
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
        }
        target.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val targetUrl = request?.url?.toString() ?: return true
                val expected = lastRequestedUrl ?: prefs.getString(KEY_URL, null)
                // Pin navigation strictly to the paired PC's origin; block external redirects.
                return !CompanionUrlNormalizer.isSameOrigin(targetUrl, expected)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                mainFrameLoadFailed = false
                super.onPageStarted(view, url, favicon)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                mainHandler.removeCallbacks(loadTimeout)
                if (!mainFrameLoadFailed && url != null) {
                    val expected = lastRequestedUrl
                    if (expected != null && !CompanionUrlNormalizer.isSameOrigin(url, expected)) {
                        handleLoadFailure(url, "Blocked cross-origin redirect")
                        super.onPageFinished(view, url)
                        return
                    }
                    lastRequestedUrl = url
                    // Failsafe: Only persist a verified same-origin URL (stripped of query token).
                    val cleanUrl = CompanionUrlNormalizer.stripQueryAndFragment(url)
                    if (cleanUrl != null && (cleanUrl.startsWith("http://") || cleanUrl.startsWith("https://"))) {
                        val uri = try { java.net.URI(cleanUrl) } catch (_: Exception) { null }
                        uri?.host?.let { failedConnections.remove(it) }
                        verifyCompanionAndPersist(view, cleanUrl)
                    }
                    showConnectedPage()
                }
                super.onPageFinished(view, url)
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    handleLoadFailure(
                        request.url?.toString() ?: lastRequestedUrl,
                        error?.description?.toString()
                    )
                }
                super.onReceivedError(view, request, error)
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 0) >= 400) {
                    handleLoadFailure(
                        request.url?.toString() ?: lastRequestedUrl,
                        "HTTP ${errorResponse?.statusCode}"
                    )
                }
                super.onReceivedHttpError(view, request, errorResponse)
            }

            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                recreateWebView()
                handleLoadFailure(
                    lastRequestedUrl,
                    if (detail?.didCrash() == true) "WebView renderer crashed" else "WebView renderer exited"
                )
                return true
            }
        }
        target.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(msg: ConsoleMessage): Boolean {
                if (BuildConfig.DEBUG) {
                    val redacted = CompanionUrlNormalizer.redactSecrets(msg.message())
                    Log.d("LightsOutWeb", "$redacted @${CompanionUrlNormalizer.redactForLog(msg.sourceId())}:${msg.lineNumber()}")
                }
                return true
            }
        }
    }

    private fun recreateWebView() {
        val old = webView
        val parent = old.parent as? ViewGroup
        val idx = parent?.indexOfChild(old) ?: -1
        val lp = old.layoutParams
        val visibility = old.visibility
        try {
            old.stopLoading()
            parent?.removeView(old)
            old.destroy()
        } catch (_: Exception) {}
        val replacement = WebView(this).apply {
            id = R.id.webview
            this.visibility = visibility
            if (lp != null) layoutParams = lp
        }
        configureWebView(replacement)
        if (parent != null && idx >= 0) parent.addView(replacement, idx)
        webView = replacement
    }

    private fun verifyCompanionAndPersist(view: WebView?, cleanUrl: String) {
        view?.evaluateJavascript(
            "(function(){try{return Boolean(document.getElementById('pair-card')&&document.getElementById('status-pill'))}catch(e){return false}})()"
        ) { isCompanion ->
            if (isCompanion == "true") {
                prefs.edit().putString(KEY_URL, cleanUrl).apply()
                capturePersistedPageToken(view, cleanUrl)
            }
        }
    }

    private fun launchScanner() {
        scanLauncher.launch(Intent(this, ScannerActivity::class.java))
    }

    private fun showWeb(url: String) {
        mainHandler.removeCallbacks(loadTimeout)
        // This call supersedes any subnet scan kicked off by an earlier
        // failure -- whatever it finds is no longer relevant to what's about
        // to be shown. See scanGeneration / handleLoadFailure.
        scanGeneration++
        lastRequestedUrl = url
        mainFrameLoadFailed = false
        // Captured here, at the moment a URL is actually provided (QR scan,
        // manual paste, or an auto-reconnect), rather than read back out of
        // the WebView later -- companion.html strips `#k=` (or an old `?t=`) from the address
        // bar via history.replaceState almost immediately after load, so by
        // the time onPageFinished's callback reports a URL, the token is
        // already gone from it. See CompanionUrlNormalizer.extractToken.
        val host = CompanionUrlNormalizer.hostOf(url)
        val tokenInUrl = CompanionUrlNormalizer.extractToken(url)
        if (tokenInUrl != null) {
            prefs.edit().putString(KEY_TOKEN, tokenInUrl).putString(KEY_TOKEN_HOST, host).apply()
        } else if (CompanionUrlNormalizer.shouldInvalidateStaleToken(host, tokenInUrl, prefs.getString(KEY_TOKEN_HOST, null))) {
            // Token-less URL against a host the stored token wasn't captured
            // for (e.g. the bare-host auto-detect flow pairing to a second
            // PC) -- drop it so a later load failure doesn't scan-reconnect
            // this new pairing using a different PC's token.
            prefs.edit().remove(KEY_TOKEN).remove(KEY_TOKEN_HOST).apply()
        }
        showConnecting(R.string.connecting_detail)
        autoDetectCard.visibility = View.GONE
        webView.loadUrl(url)
        mainHandler.postDelayed(loadTimeout, MAIN_FRAME_TIMEOUT_MS)
    }

    private fun showSetup(prefill: String?) {
        mainHandler.removeCallbacks(loadTimeout)
        scanGeneration++ // see showWeb
        webView.visibility = View.GONE
        connecting.visibility = View.GONE
        setup.visibility = View.VISIBLE
        if (prefill != null) urlInput.setText(prefill)
    }

    private fun showConnecting(detailRes: Int) {
        webView.visibility = View.GONE
        setup.visibility = View.GONE
        connectingDetail.setText(detailRes)
        connecting.visibility = View.VISIBLE
    }

    private fun showConnectedPage() {
        connecting.visibility = View.GONE
        setup.visibility = View.GONE
        webView.visibility = View.VISIBLE
    }

    private fun capturePersistedPageToken(view: WebView?, pageUrl: String?) {
        view?.evaluateJavascript(
            "(function(){try{return localStorage.getItem('$PAGE_TOKEN_KEY')||''}catch(e){return ''}})()"
        ) { encodedValue ->
            val token = try {
                JSONArray("[$encodedValue]").optString(0).takeIf { it.isNotBlank() }
            } catch (_: Exception) {
                null
            }
            if (token != null) {
                // KEY_TOKEN_HOST must always describe whichever host KEY_TOKEN
                // was captured for, regardless of which of the two capture
                // paths (a token-bearing URL in showWeb, or this localStorage
                // mirror) actually wrote it -- otherwise shouldInvalidateStaleToken
                // would compare a fresh token against a stale/mismatched host.
                prefs.edit().putString(KEY_TOKEN, token).putString(KEY_TOKEN_HOST, CompanionUrlNormalizer.hostOf(pageUrl)).apply()
            }
        }
    }

    private fun handleLoadFailure(url: String?, detail: String?) {
        if (mainFrameLoadFailed) return
        mainFrameLoadFailed = true
        mainHandler.removeCallbacks(loadTimeout)
        Log.w("LightsOutApp", "Failed to load companion URL ${CompanionUrlNormalizer.redactForLog(url)}: ${detail ?: "unknown error"}")

        // Failsafe: add IP to failed connection registry to trigger cool-down
        val uri = try { url?.let { java.net.URI(it) } } catch (_: Exception) { null }
        val ip = uri?.host
        if (ip != null) {
            failedConnections[ip] = System.currentTimeMillis()
        }

        webView.stopLoading()

        // Security: never auto-transmit a stored pairing token to a newly
        // discovered IP on the LAN (a rogue host on shared Wi-Fi could forge a
        // discovery response to harvest the token). Treat subnet discovery as
        // advisory: show the candidate on the setup screen for explicit user tap.
        val now = System.currentTimeMillis()
        if (now - lastScanAttemptAt > SCAN_COOLDOWN_MS) {
            lastScanAttemptAt = now
            scanGeneration++
            showConnecting(R.string.reconnecting_detail)
            val myGeneration = scanGeneration
            Toast.makeText(this, R.string.reconnecting, Toast.LENGTH_SHORT).show()
            SubnetScanner.findCompanion(applicationContext) { foundHost ->
                runOnUiThread {
                    if (CompanionUrlNormalizer.isStaleScan(myGeneration, scanGeneration)) return@runOnUiThread
                    fallBackToSetup(url)
                    if (foundHost != null && foundHost != ip && CompanionUrlNormalizer.isPrivateIpv4(foundHost)) {
                        Log.i("LightsOutApp", "Subnet scan discovered candidate companion at $foundHost (awaiting user confirmation)")
                        lastDiscoveredIp = foundHost
                        detectedPcName.text = "PC at $foundHost"
                        autoDetectCard.visibility = View.VISIBLE
                    }
                }
            }
        } else {
            fallBackToSetup(url)
        }
    }

    private fun fallBackToSetup(url: String?) {
        showSetup(url ?: prefs.getString(KEY_URL, null))
        Toast.makeText(this, R.string.connection_failed, Toast.LENGTH_LONG).show()
    }

    override fun onResume() {
        super.onResume()
        startUdpDiscovery()
        // Back in the app: the page has the controls, so the shade copy goes.
        stopService(Intent(this, PcTimerService::class.java))
        pcRunActive = false
        mainHandler.post(pcRunProbe)
    }

    override fun onPause() {
        super.onPause()
        scanGeneration++ // a paused Activity's stale scan result must not act later
        stopUdpDiscovery()
        mainHandler.removeCallbacks(pcRunProbe)
        // Started here, while the app is still in the foreground, so Android
        // allows it. The flag is the page's own last state, read every few seconds.
        if (pcRunActive && webView.visibility == View.VISIBLE) PcTimerService.follow(this)
    }

    // The page sets window.loPcRunActive from each PC state frame. Only that
    // yes/no is read; nothing else leaves the page.
    private var pcRunActive = false
    private val pcRunProbe = object : Runnable {
        override fun run() {
            if (::webView.isInitialized && webView.visibility == View.VISIBLE) {
                webView.evaluateJavascript("(function(){return window.loPcRunActive===true})()") { v -> pcRunActive = v == "true" }
            }
            mainHandler.postDelayed(this, PC_RUN_PROBE_MS)
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(loadTimeout)
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }

    private fun startUdpDiscovery() {
        if (isListening) return
        isListening = true
        udpThread = Thread {
            val buffer = ByteArray(1024)
            while (isListening) {
                try {
                    val socket = udpSocket ?: java.net.DatagramSocket(58733).also { udpSocket = it }
                    socket.soTimeout = 3000
                    val packet = java.net.DatagramPacket(buffer, buffer.size)
                    socket.receive(packet)
                    val message = String(packet.data, 0, packet.length).trim()
                    if (message.startsWith("LIGHTSOUT_FAMILY_V1")) {
                        val parts = message.split("|")
                        if (parts.size >= 2) {
                            val pcName = parts[1]
                            val ip = packet.address?.hostAddress
                            if (ip != null) {
                                runOnUiThread {
                                    onPcDiscovered(pcName, ip)
                                }
                            }
                        }
                    }
                } catch (e: java.net.SocketTimeoutException) {
                    // socket timeout is expected, just loop
                } catch (e: Exception) {
                    Log.d("LightsOutApp", "UDP socket error or closed: ${e.message}")
                    try {
                        udpSocket?.close()
                    } catch (_: Exception) {}
                    udpSocket = null
                    if (isListening) {
                        try { Thread.sleep(2000) } catch (_: Exception) {}
                    }
                }
            }
        }.apply {
            name = "LightsOutUdpDiscovery"
            start()
        }
    }

    private fun stopUdpDiscovery() {
        isListening = false
        try {
            udpSocket?.close()
        } catch (_: Exception) {}
        udpSocket = null
        udpThread = null
    }

    private fun onPcDiscovered(pcName: String, ip: String) {
        if (!isListening) return
        if (!CompanionUrlNormalizer.isLocalOrPrivateHost(ip)) return
        val cleanName = pcName.replace(Regex("[\\x00-\\x1f\\x7f]"), "").trim().take(64).ifEmpty { ip }
        lastDiscoveredIp = ip

        // Failsafe check: if this IP recently failed, enforce 30 seconds cool-down.
        val lastFail = failedConnections[ip] ?: 0L
        if (System.currentTimeMillis() - lastFail < 30000L) {
            return
        }

        // Security: UDP beacons are unauthenticated on the LAN, so never
        // automatically transmit a stored pairing token to a discovered IP.
        // Surface the discovered PC on the setup card for explicit user choice.
        if (setup.visibility == View.VISIBLE) {
            detectedPcName.text = "$cleanName ($ip)"
            autoDetectCard.visibility = View.VISIBLE
        }
    }

    override fun onCreateOptionsMenu(menu: Menu): Boolean {
        menuInflater.inflate(R.menu.main_menu, menu)
        menu.findItem(R.id.action_pc_shade)?.isChecked = PcTimerService.enabled(this)
        return true
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId == android.R.id.home) { finish(); return true }
        if (item.itemId == R.id.action_pc_shade) {
            val on = !item.isChecked
            item.isChecked = on
            PcTimerService.setEnabled(this, on)
            Toast.makeText(this, if (on) R.string.pc_shade_on else R.string.pc_shade_off, Toast.LENGTH_LONG).show()
            return true
        }
        return if (item.itemId == R.id.action_change_pc) {
            showSetup(prefs.getString(KEY_URL, null))
            true
        } else {
            super.onOptionsItemSelected(item)
        }
    }

    companion object {
        private const val KEY_URL = "companion_url"
        private const val KEY_TOKEN = "companion_token"
        private const val KEY_TOKEN_HOST = "companion_token_host"
        // The page keeps the derived phone key here (never the PC's master
        // secret). Older pages used "lightsout_pair_token" for the raw token;
        // the page migrates that itself, and this capture then overwrites
        // KEY_TOKEN with the phone key.
        private const val PAGE_TOKEN_KEY = "lightsout_phone_key"
        private const val SCAN_COOLDOWN_MS = 20_000L
        private const val MAIN_FRAME_TIMEOUT_MS = 8_000L
        private const val PC_RUN_PROBE_MS = 3_000L
    }
}
