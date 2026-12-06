# v11.5.2 loader and scheduler (test fixture)

These files are copied unchanged from the published v11.5.2 release (tag
`v11.5.2`, commit `4db94d2`, `electron/`). `test/light-rules-downgrade.test.js`
loads them to prove that a settings file written by a newer build with light
rules (`calendar.lightRules`, docs/LIGHT_CONTROL_V1.md) starts nothing on
v11.5.2. CI checks out without history, so the files are kept here.

Never edit them. The test checks each file's SHA-256:

| File | SHA-256 |
| --- | --- |
| calendar.js | d0f7a53f32ecda5f70d3d096cca2eaf461b96cb92367e41df32a63fbbe02cea1 |
| calendarProviders.js | fc652f9f8cba42294d1c2f817eb4d3225e2fb3df562dc8b4f92b7d501ec45907 |
| calendarRecurrence.js | 3f52a9d73e4b8bd909c01df9c7f1aac9f818b8fbcae12b4b88da183e893dcb8b |
| clockFaces.js | 745fd1defe587bb7f28f56070d5e368fb9619374ec5012d74888ac673236ccf8 |
| routineModel.js | 7b75d11c7e1bb920e4cfaf39dcc567a686aae60084725f29ea287267288cda2e |
| settings.js | 49cde4a9aa5eb0255657cd7d79d16abffe9ee1f3f8cb32406d11ab783333df90 |
