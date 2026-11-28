'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const firewall = require('../companionFirewall');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

test('firewall creation is private-only, program-scoped, and grouped as app-owned', () => {
  const command = firewall.configureOwnedRulesCommand("C:\\Program Files\\Lights Out\\Lights Out.exe", 58732);
  assert.match(command, /-Profile Private/);
  assert.doesNotMatch(command, /Public|Profile Any|-Program Any/i);
  assert.match(command, /-Program 'C:\\Program Files\\Lights Out\\Lights Out\.exe'/);
  assert.match(command, /-Group 'Lights Out Companion'/);
  assert.match(command, /-LocalPort 58732/);
});

test('firewall rollback and removal target this executable\'s exact names within the app group', () => {
  const remove = firewall.removeOwnedRulesCommand('C:\\Lights Out.exe');
  const names = firewall.ruleNamesForExecutable('C:\\Lights Out.exe');
  assert.ok(remove.includes(`Get-NetFirewallRule -Name @('${names.tcp}', '${names.udp}')`));
  assert.match(remove, /Where-Object \{ \$_\.Group -eq 'Lights Out Companion' \}/);
  assert.equal(firewall.removeOwnedRulesCommand(), firewall.removeOwnedRulesCommand(process.execPath), 'default is this executable');
  const command = firewall.configureOwnedRulesCommand('C:\\Lights Out.exe', 60001);
  assert.equal(command.split(remove).length - 1, 2, 'transaction should remove owned rules before create and on failure');
  assert.ok(command.indexOf(remove) < command.indexOf(`New-NetFirewallRule -Name '${names.tcp}'`), 'replace in place: remove the exact pair, then create it');
  assert.ok(command.includes(`New-NetFirewallRule -Name '${names.udp}'`));
  assert.doesNotMatch(command, /Get-NetFirewallRule -DisplayName/);
});

test('real PowerShell pipelines replace in place and preserve another executable\'s and legacy rules during rollback and removal', { skip: process.platform !== 'win32' }, () => {
  const executable = 'C:\\Lights Out\\Lights Out.exe';
  const otherExecutable = 'C:\\QA\\win-unpacked\\Lights Out.exe';
  const script = `
    $script:rules = @{}
    $script:failUdp = $false
    function Get-NetFirewallRule {
      [CmdletBinding()] param([string[]]$Name)
      foreach ($key in $Name) { if ($script:rules.ContainsKey($key)) { $script:rules[$key] } }
    }
    function Remove-NetFirewallRule {
      [CmdletBinding()] param([Parameter(ValueFromPipeline=$true)]$InputObject)
      process { $script:rules.Remove($InputObject.Name) }
    }
    function New-NetFirewallRule {
      [CmdletBinding()] param($Name,$DisplayName,$Group,$Direction,$Action,$Protocol,$LocalPort,$Program,$Enabled,$Profile)
      if ($script:failUdp -and $Protocol -eq 'UDP') { throw 'Injected UDP creation failure' }
      if ($script:rules.ContainsKey($Name)) { throw 'Duplicate rule name' }
      $rule = [pscustomobject]@{Name=$Name;Group=$Group;Program=$Program;LocalPort=$LocalPort;Protocol=$Protocol}
      $script:rules[$Name] = $rule
      $rule
    }
    $script:rules['legacy'] = [pscustomobject]@{Name='legacy';Group='Lights Out Companion';Program='C:\\Original\\Lights Out.exe';LocalPort=58732;Protocol='TCP'}
    ${firewall.configureOwnedRulesCommand(executable, 60001)}
    ${firewall.configureOwnedRulesCommand(otherExecutable, 60002)}
    if ($script:rules.Count -ne 5) { throw 'Executables did not create separate rule pairs' }
    ${firewall.configureOwnedRulesCommand(executable, 60003)}
    ${firewall.configureOwnedRulesCommand(executable, 60003)}
    if ($script:rules.Count -ne 5) { throw 'Reconfigure accumulated rules instead of replacing in place' }
    if (@($script:rules.Values | Where-Object { $_.LocalPort -eq 60002 }).Count -ne 1) { throw 'Reconfigure removed the other executable' }
    if (@($script:rules.Values | Where-Object { $_.LocalPort -eq 60003 }).Count -ne 1) { throw 'Reconfigure did not apply the new port' }
    $script:failUdp = $true
    try { ${firewall.configureOwnedRulesCommand(executable, 60004)} } catch { }
    if ($script:rules.Count -ne 3 -or -not $script:rules.ContainsKey('legacy')) { throw 'Rollback removed unowned rules' }
    $script:failUdp = $false
    ${firewall.removeOwnedRulesCommand(executable)}
    if ($script:rules.Count -ne 3) { throw 'Removal touched the other executable' }
    ${firewall.removeOwnedRulesCommand(otherExecutable)}
    if ($script:rules.Count -ne 1 -or -not $script:rules.ContainsKey('legacy')) { throw 'Legacy rule was removed' }
    'OWNERSHIP_PRESERVED'
  `;
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 15000
  });
  assert.match(output, /OWNERSHIP_PRESERVED/);
});

test('firewall command rejects unsafe ports and escapes executable paths', () => {
  assert.throws(() => firewall.configureOwnedRulesCommand('C:\\app.exe', 80));
  const command = firewall.configureOwnedRulesCommand("C:\\A'B\\app.exe", 58732);
  assert.match(command, /C:\\A''B\\app\.exe/);
});

test('firewall snapshot is limited to the app-owned group', () => {
  const command = firewall.snapshotOwnedRulesCommand();
  assert.match(command, /Get-NetFirewallRule -Group 'Lights Out Companion'/);
  assert.match(command, /Program/);
});

test('firewall snapshot handles 0, 1, and multiple rules with bulk InstanceID join in PowerShell', { skip: process.platform !== 'win32' }, () => {
  const snapshotCmd = firewall.snapshotOwnedRulesCommand();
  const script = `
    $script:rules = @()
    $script:apps = @()
    $script:ports = @()
    function Get-NetFirewallRule {
      [CmdletBinding()] param([string]$Group)
      $script:rules | Where-Object { $_.Group -eq $Group }
    }
    function Get-NetFirewallApplicationFilter { [CmdletBinding()] param(); $script:apps }
    function Get-NetFirewallPortFilter { [CmdletBinding()] param(); $script:ports }
    function Invoke-Snap { ${snapshotCmd} }

    $zero = Invoke-Snap

    $script:rules = @(
      [pscustomobject]@{ Name='LightsOutCompanion-1-a-TCP'; DisplayName='Lights Out Companion TCP'; Group='Lights Out Companion'; Profile='Private'; Direction='Inbound'; Action='Allow'; Enabled='True' }
    )
    $script:apps = @(
      [pscustomobject]@{ InstanceID='LightsOutCompanion-1-a-TCP'; Program='C:\\App\\Lights Out.exe' },
      [pscustomobject]@{ InstanceID='UnrelatedRule'; Program='C:\\Other\\app.exe' }
    )
    $script:ports = @(
      [pscustomobject]@{ InstanceID='LightsOutCompanion-1-a-TCP'; Protocol='TCP'; LocalPort='58732' }
    )
    $one = Invoke-Snap

    $script:rules += [pscustomobject]@{ Name='LightsOutCompanion-1-a-UDP'; DisplayName='Lights Out Companion Discovery UDP'; Group='Lights Out Companion'; Profile='Private'; Direction='Inbound'; Action='Allow'; Enabled='True' }
    $script:apps += [pscustomobject]@{ InstanceID='LightsOutCompanion-1-a-UDP'; Program='C:\\App\\Lights Out.exe' }
    $script:ports += [pscustomobject]@{ InstanceID='LightsOutCompanion-1-a-UDP'; Protocol='UDP'; LocalPort=@('58733','58734') }
    $two = Invoke-Snap

    [pscustomobject]@{ zero = $zero; one = $one; two = $two } | ConvertTo-Json -Compress -Depth 4
  `;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8', windowsHide: true, timeout: 15000, env: { ...process.env, PSModulePath: '' }
  });
  const res = JSON.parse(output.trim());
  assert.deepEqual(JSON.parse(res.zero), []);
  const oneParsed = JSON.parse(res.one);
  assert.equal(oneParsed.Name, 'LightsOutCompanion-1-a-TCP');
  assert.equal(oneParsed.Program, 'C:\\App\\Lights Out.exe');
  assert.equal(oneParsed.Protocol, 'TCP');
  assert.equal(oneParsed.LocalPort, '58732');
  const twoParsed = JSON.parse(res.two);
  assert.equal(Array.isArray(twoParsed), true);
  assert.equal(twoParsed.length, 2);
  assert.equal(twoParsed[1].LocalPort, '58733,58734');
});

test('a new process for the same executable targets the same pair, so a killed process\'s pair is replaced, not leaked (M4)', () => {
  // A fresh module instance stands in for the next launch after the nightly
  // shutdown killed the previous one. Before 2026-11-28 the names held a
  // pid + random UUID, so these differed and each night leaked one pair.
  const nextLaunch = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'companionFirewall.js'), 'utf8'), {
    require, process, module: nextLaunch
  });
  const exe = 'C:\\Users\\me\\AppData\\Local\\Programs\\Lights Out\\Lights Out.exe';
  assert.equal(nextLaunch.exports.removeOwnedRulesCommand(exe), firewall.removeOwnedRulesCommand(exe));
  assert.equal(JSON.stringify(nextLaunch.exports.ruleNamesForExecutable(exe)), JSON.stringify(firewall.ruleNamesForExecutable(exe)));
});
