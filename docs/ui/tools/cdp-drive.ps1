# CDP 辅助：通过 WebView2 远程调试端口驱动灵叙 dev 版（截图/点击/输入/查询）
param([string]$Cmd = "targets")

$ErrorActionPreference = "Stop"
$script:CDP_WS = $null
$script:CDP_ID = 0

function Get-Targets {
  (Invoke-RestMethod "http://127.0.0.1:9222/json")
}

function Connect-CDP {
  $targets = Get-Targets
  $page = $targets | Where-Object { $_.type -eq "page" } | Select-Object -First 1
  if (-not $page) { throw "no page target" }
  $ws = New-Object System.Net.WebSockets.ClientWebSocket
  $ct = [System.Threading.CancellationToken]::None
  $ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, $ct).GetAwaiter().GetResult()
  $script:CDP_WS = $ws
  return $page
}

function Receive-Msg {
  $buf = New-Object byte[] 1048576
  $sb = New-Object System.Text.StringBuilder
  while ($true) {
    $seg = New-Object System.ArraySegment[byte] -ArgumentList @(,$buf)
    $res = $script:CDP_WS.ReceiveAsync($seg, [System.Threading.CancellationToken]::None).GetAwaiter().GetResult()
    $len = $res.Count
    if ($len -gt 0) {
      $chunk = $buf[0..($len-1)]
      [void]$sb.Append([System.Text.Encoding]::UTF8.GetString($chunk))
    }
    if ($res.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) { throw "ws closed" }
    if ($res.EndOfMessage) { break }
  }
  return ($sb.ToString() | ConvertFrom-Json)
}

function Invoke-CDP([string]$method, $params) {
  if (-not $script:CDP_WS) { Connect-CDP | Out-Null }
  $script:CDP_ID++
  $id = $script:CDP_ID
  $payload = @{ id = $id; method = $method }
  if ($null -ne $params) { $payload.params = $params }
  $json = $payload | ConvertTo-Json -Depth 20 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $seg = New-Object System.ArraySegment[byte] -ArgumentList @(,$bytes)
  $script:CDP_WS.SendAsync($seg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [System.Threading.CancellationToken]::None).GetAwaiter().GetResult()
  while ($true) {
    $msg = Receive-Msg
    if ($msg.id -eq $id) {
      if ($msg.error) { throw ("CDP error: " + ($msg.error | ConvertTo-Json -Compress)) }
      return $msg.result
    }
    # 其他消息（事件）丢弃
  }
}

function Eval-JS([string]$expr) {
  $r = Invoke-CDP "Runtime.evaluate" @{ expression = $expr; returnByValue = $true; awaitPromise = $true }
  if ($r.exceptionDetails) { return @{ error = $r.exceptionDetails.exception.description } }
  return $r.result.value
}

function Save-Shot([string]$path) {
  $r = Invoke-CDP "Page.captureScreenshot" @{ format = "png"; captureBeyondViewport = $false }
  $dir = Split-Path -Parent $path
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  [System.IO.File]::WriteAllBytes($path, [Convert]::FromBase64String($r.data))
  return $path
}

function Click-At([double]$x, [double]$y) {
  Invoke-CDP "Input.dispatchMouseEvent" @{ type = "mouseMoved"; x = $x; y = $y } | Out-Null
  Start-Sleep -Milliseconds 120
  Invoke-CDP "Input.dispatchMouseEvent" @{ type = "mousePressed"; x = $x; y = $y; button = "left"; clickCount = 1 } | Out-Null
  Start-Sleep -Milliseconds 60
  Invoke-CDP "Input.dispatchMouseEvent" @{ type = "mouseReleased"; x = $x; y = $y; button = "left"; clickCount = 1 } | Out-Null
}

function Click-El([string]$selector, [int]$index = 0) {
  $selJson = $selector | ConvertTo-Json -Compress
  $js = "(() => { const els = document.querySelectorAll(" + $selJson + "); const el = els[" + $index + "]; if (!el) return null; el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2, text: (el.innerText||'').slice(0,40), w: r.width, h: r.height }; })()"
  $box = Eval-JS $js
  if ($null -eq $box) { throw "element not found: $selector [$index]" }
  if ($box -is [System.Collections.IDictionary]) { $hasErr = $box.ContainsKey("error") } else { $hasErr = $box.PSObject.Properties.Name -contains "error" }
  if ($hasErr) { throw "eval error: $($box.error)" }
  Click-At $box.x $box.y
  return $box
}

function Set-Input([string]$selector, [int]$index, [string]$value) {
  $js = @"
(() => {
  const el = document.querySelectorAll('$selector')[$index];
  if (!el) return { ok:false };
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, `"$value`");
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok:true, value: el.value, label: (el.getAttribute('placeholder')||'') };
})()
"@
  Eval-JS $js
}

function Click-Text([string]$text, [string]$tag = "*") {
  $script = @"
(() => {
  const t = `"$text`";
  const list = Array.from(document.querySelectorAll('$tag'));
  const el = list.find(e => (e.innerText || '').trim().includes(t) || (e.getAttribute('aria-label')||'').includes(t));
  if (!el) return { ok: false, count: list.length };
  el.click();
  return { ok: true, tag: el.tagName, text: (el.innerText||'').slice(0,30) };
})()
"@
  Eval-JS $script
}

function Type-Text([string]$text) {
  Invoke-CDP "Input.insertText" @{ text = $text } | Out-Null
}

function Send-Key([int]$vk, [string]$key, [string]$code, [int]$mods = 0) {
  Invoke-CDP "Input.dispatchKeyEvent" @{ type = "rawKeyDown"; windowsVirtualKeyCode = $vk; key = $key; code = $code; modifiers = $mods } | Out-Null
  Invoke-CDP "Input.dispatchKeyEvent" @{ type = "keyUp"; windowsVirtualKeyCode = $vk; key = $key; code = $code; modifiers = $mods } | Out-Null
}

function Set-Metrics([int]$width, [int]$height, [int]$dsf = 1, [bool]$mobile = $false) {
  Invoke-CDP "Emulation.setDeviceMetricsOverride" @{ width = $width; height = $height; deviceScaleFactor = $dsf; mobile = $mobile } | Out-Null
}

function Clear-Metrics {
  Invoke-CDP "Emulation.clearDeviceMetricsOverride" | Out-Null
}

switch ($Cmd) {
  "targets" { Get-Targets | ForEach-Object { "{0} | {1} | {2}" -f $_.type, $_.url, $_.webSocketDebuggerUrl } }
}

function Click-Small([string]$text, [string]$tag = "div,button,li,a") {
  $t = $text | ConvertTo-Json -Compress
  $tags = $tag | ConvertTo-Json -Compress
  $js = "(() => { const t = " + $t + "; const els = Array.from(document.querySelectorAll(" + $tags + ")).filter(e => (e.innerText||'').trim().includes(t)); if (!els.length) return null; els.sort((a,b)=>{const ra=a.getBoundingClientRect(), rb=b.getBoundingClientRect(); return (ra.width*ra.height)-(rb.width*rb.height);}); const el = els[0]; el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return { x: r.left+r.width/2, y: r.top+r.height/2, text:(el.innerText||'').slice(0,30), w:r.width, h:r.height }; })()"
  $box = Eval-JS $js
  if ($null -eq $box) { throw "text not found: $text" }
  Click-At $box.x $box.y
  return $box
}
