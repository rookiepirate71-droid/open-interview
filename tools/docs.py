"""Build the static /docs/ routes and local search index from one guide."""
from pathlib import Path
from html import escape
import json, re
root=Path(__file__).resolve().parents[1]/"docs"
repo="https://github.com/rookiepirate71-droid/voice2voice"
release=f"{repo}/releases/tag/v0.2.1-windows.3"
download=f"{repo}/releases/download/v0.2.1-windows.3/open-interview-rune-0.2.1-windows.3-x64.zip"
pages=[]
def page(group,slug,title,intro,*sections):
    pages.append((group,slug,title,intro,sections))

start="Getting started"
studio="Voice studio"
manage="Models and APIs"
trust="Privacy and security"
helpgroup="Reference"

page(start,"","Introduction","Voice2Voice is a voice-to-voice app. Speak with up to three AI partners in your browser, or practise locally on Windows with Rune or Blood.",
("Open a voice room", """<p><a class="cta" href="../#studio">Set up a room</a></p>
<p>Pick one of eight modes. Select one voice, or choose Group and add a second or third partner. Check your microphone locally before connecting. Try a debate, rehearse a pitch or use Free talk.</p>
<p>Live rooms use OpenAI Realtime. Each partner has a separate billed session. Open <b>Connect voice</b> for setup, review the cost and give consent before joining. Use Mute to pause the microphone or Interrupt to stop a reply. End room closes all connections.</p>"""),
("Connect from your computer",f"""<p>With Node 24 installed, open the <a href="{repo}">Voice2Voice repository</a> in your terminal. Set <code>OPENAI_API_KEY</code> in the terminal environment. Run <code>node voice/serve.mjs</code> and open the private link it prints. Keep the key and link private.</p>
<p>Alternatively, enter one short-lived Realtime client secret per partner in the browser. Never enter a permanent API key on this site. Partner ratings and pause preferences are optional. You can erase them in Voice settings.</p>"""),
("Desktop practice", """<p><a href="../desktop.html#install">Compare Rune and Blood</a> for local English (US) practice. The guides below cover the earlier Rune Windows Preview 3.</p>"""),
("Earlier Rune preview",f"""<p><a class="cta" href="{download}">Download Windows x64 ↓</a> &nbsp; <a href="install/">Check requirements</a></p>
<p>Extract the portable ZIP and open <code>open-interview-rune.exe</code>. Select Interview and press <b>Start with microphone</b>. Answer when the orb turns blue and the studio says <b>Your turn</b>.</p>
<a href="../public/rune-ui-windows-parchment.png"><img src="../public/rune-ui-windows-parchment.png" width="1450" height="950" alt="Windows voice studio with the Interview mode pinned beside the coral avatar"></a>"""),
("What runs locally","Windows Preview 3 uses English (US) Windows Speech for recognition and playback. You can complete both turns without an API key or a model download. The follow-up and spoken tip use rules. The studio does not assign a grade or support interruptions."),
("Where to go next",'<p>Choose a <a href="modes/">practice mode</a>, create a <a href="profiles/">profile</a> or connect an <a href="models/">optional model</a> for written coaching. These guides describe Windows Preview 3. The separate Linux release has a different interface.</p>'))

page(start,"install","Installation","Install the portable release and verify the archive before opening it.",
("Windows requirements","Use Windows 10 or 11 x64, a current graphics driver, Windows PowerShell 5.1, .NET Framework, speakers and a microphone. Install the English (United States) speech pack in Windows language options. Allow desktop microphone access in Windows privacy settings."),
("Verify the download",f"""<p>Download the ZIP and SHA256SUMS from the <a href="{release}">same GitHub release</a>. Open PowerShell in the download folder.</p>
<pre><code>Get-FileHash .\\open-interview-rune-0.2.1-windows.3-x64.zip -Algorithm SHA256
Get-Content .\\SHA256SUMS</code></pre><p>Compare all 64 characters of the hash with the matching line. If they differ, discard the download. A matching hash checks the file against the published checksum. This preview has no Authenticode signature.</p>"""),
("Launch Rune","Extract all files into a writable folder. Run <code>open-interview-rune.exe</code>. The included WINDOWS.md is an offline quick guide. No Rust installation is required."),
("Linux",f'Use the <a href="{repo}/releases/tag/v0.2.0-rune">Linux x64 release</a> for the Debian package or tar archive. The Windows speech worker and DPAPI protection are specific to Windows.'))

page(studio,"practice","Voice practice","Take a two-turn exercise from opening question to a spoken tip.",
("Listen and answer","Choose a mode in the sidebar. Start with microphone begins a guided session. The coral orb responds to the synthesized sound. When you see <b>Your turn</b>, speak into your default microphone. The blue orb follows the input level. The prompt stays visible."),
("Finish your turn","Pause after answering. Windows dictates your words and the studio asks one follow-up. Wait until your turn before speaking again. A long pause may end your answer early. Use Escape or Stop practice to release the microphone. The mode stays locked during practice."),
("Review and retry","After both answers, listen to the tip and review the recognized words. For example, in Interview, mention a measured result and practise explaining how you verified it. Recognition can be wrong. Use Clear session to remove the transcript or New to prepare another round."),
("Speed and motion","In Settings → General, choose Slower, Normal or Faster. The speed applies to your current profile. Reduce motion freezes the orb while text prompts continue. Dark and Light change the theme for every profile."))

page(studio,"modes","Six practice modes","Pick the kind of conversation you want to rehearse. Each mode uses the same listen, answer, follow-up rhythm.",
("Interview","Describe a problem you solved, what you did and the impact. The follow-up can ask how you checked a number. Try distinguishing your own contribution from the team’s."),
("Language","Describe somewhere you like to visit and invite a friend there. The recognition language in this release is English (US)."),
("Social Skills","Introduce yourself to a new colleague. Follow up with an open question about their work."),
("Study Mode","Recall why randomized timeouts prevent split votes in Raft and the range in the built-in example, 150 to 300 milliseconds. This exercise uses the supplied example. It does not import your files."),
("Speech Practice","Explain one familiar idea in two sentences, then reduce it to one. Compare the two versions. The app does not score your accent or pitch."),
("Free Talk","Recall a moment from your week and explain what made it memorable. This is a guided exercise with two turns."))

page(studio,"profiles","Profiles and pins","Give each person using this Windows login a separate practice setup.",
("Make a profile","Open Profiles → New profile. Enter a unique name of up to 22 characters and an optional goal of up to 64. Create the profile, then choose a card color. Save changes after editing the name or goal."),
("Organize the sidebar","Choose a mode and press Pin mode. Unpin mode moves it back to Practice. The magnifier at the bottom opens a mode filter. Type part of a mode name and choose a result. The book icon opens these docs. Select New to prepare a fresh session. If the screen shows previous answers, select Confirm to clear them."),
("Switch or remove","Select another profile card to switch. This clears the session. To delete a profile, press Remove profile and confirm. Removing the final profile restores Guest. The selected mode, pins and speaking speed belong to the profile."),
("Shared settings","Theme, reduced motion, model endpoint, vault and provider permissions belong to the Windows login. Profiles do not require passwords. For access separation use different Windows accounts."))

page(manage,"models","Model library","Manage models served by your own Ollama installation. Windows Speech continues to handle the microphone and spoken prompts.",
("Connect an endpoint",'<p>Install and start <a href="https://ollama.com/download/windows">Ollama for Windows</a> if you want local written coaching. Open Models. The default address is <code>http://127.0.0.1:11434</code>. Enter the local port and a model tag. Choose <b>Save and test</b>. Refresh reads the installed list again.</p>'),
("Download a model","Use Download on a library entry or enter an exact model tag and choose Pull tag. Verify the saved port and tag in the confirmation panel. Confirm starts an Ollama pull. Allow enough free disk space. Downloads may be several GB. Progress refers to the current layer."),
("Use, update or delete","Installed models show the tag, size and available parameter and quantization details. Choose Use to set the coach. Update pulls the tag again. Delete removes it from the service after confirmation, affecting every client. If you removed the selected model, select another installed tag before coaching."),
("Request a written tip","Finish both turns. In Session review, verify the endpoint and choose Send answers to local coach. Both answer texts go to that service. The service can log or forward them. Use a trusted local model and avoid cloud-backed tags for private material. The elapsed time includes generation."),
("If the list is empty",'Check that Ollama is running and the port matches. Use <a href="../api/">API checks</a> to distinguish a connection error from a reachable service with zero models.'))

page(manage,"api","API checks and latency","Measure a real request without submitting interview answers.",
("Run a check","Open Models → API checks or Settings → API keys. Select a provider in Provider defaults, then choose Check API. Cloud checks require a key and cloud consent. The app checks a model-list endpoint. No test generation or audio stream is started."),
("Read milliseconds","Timing begins just before the request and ends after reading the response or detecting failure. It can include connection setup, DNS, TLS, server work and parsing. It is one observation. Compare repeated checks on the same connection. Generation time and microphone latency are different measurements."),
("Understand results","A successful model list confirms access to that endpoint only. It cannot establish voice access, available credits or model quality. HTTP 401 or 403 suggests a key or permission issue. For HTTP 429, wait before retrying. Verify the port on connection failure. A blocked check made no network request."),
("Local endpoints",'<p>For Ollama, the list uses <code>GET /api/tags</code> on the saved loopback port. Custom OpenAI-compatible checks use <code>http://127.0.0.1:8000/v1/models</code> without credentials.</p><pre><code>Invoke-RestMethod http://127.0.0.1:11434/api/tags</code></pre>'),
("Cloud endpoints",'<ul><li><a href="https://platform.openai.com/docs/api-reference/models/list">OpenAI</a> · <code>/v1/models</code></li><li><a href="https://elevenlabs.io/docs/api-reference/models/list">ElevenLabs</a> · <code>/v1/models</code></li><li><a href="https://ai.google.dev/api/models">Gemini</a> · <code>/v1beta/models</code></li><li><a href="https://docs.sarvam.ai/api-reference/chat/models-v2">Sarvam</a> · <code>/v2/models</code></li></ul>'))

page(manage,"keys","Provider keys","Windows practice works with an empty vault. Configure a provider only when you want to check its API.",
("Save and check","Under Settings → API keys, choose the intended provider before typing in the masked field. Save Key stores it. Selecting another provider clears the draft. Allow cloud providers only if you intend to send a key to the chosen service. Check API sends the saved credential to that provider’s fixed endpoint."),
("Environment variables","If no saved entry exists, Rune can read OPENAI_API_KEY, ELEVENLABS_API_KEY, GEMINI_API_KEY or SARVAM_API_KEY from the app environment. Clear Key removes the saved entry. It does not unset a variable or revoke a remote key."),
("Revoke access","Revoke cloud access prevents further cloud checks. This permission is shared by all profiles. Revoke compromised keys in the provider’s dashboard. The budget and redaction settings do not restrict independent applications or what a connected local service may do."),
("Upgrade a legacy entry",'If the vault marks a key as legacy, type the key again and save it in Preview 3. Read <a href="../security/">Vault protection</a> before moving or restoring these files.'))

page(trust,"privacy","Privacy","Know what the desktop stores, what stays in memory and when a request leaves the app.",
("Voice and transcript","Normal Windows practice uses in-memory speech playback and recognition. Rune does not save practice audio files. Starting a session, changing mode, switching profiles, clearing a session or quitting discards the in-app transcript. Diagnostic WAV tests are different and deliberately create files."),
("Stored on Windows",'<p>Open <code>%LOCALAPPDATA%\\open-interview-rune</code> to locate desktop settings.</p><ul><li><code>studio.json</code> holds readable profiles and preferences, including the model and port.</li><li><code>vault.json</code> holds provider settings and encrypted keys.</li><li><code>vault.dpapi</code> holds the Windows-protected wrapping material for new keys.</li></ul>'),
("Network activity","The studio probes local services. Opening Models reads a local model list. Coaching sends text on request. Pulling models may contact a registry. Cloud API checks transmit a provider key. GitHub checks, downloads and opening these docs also use the network. Clearing a session cannot retract a request already sent."),
("Clear your data","Use Settings → Privacy & security → Clear session now. Remove unwanted profiles and keys separately. Quitting and uninstalling a portable app does not erase its settings folder. Review backups and the model service separately."))

page(trust,"security","Connection security","Check which encryption a specific connection negotiated and understand what protects saved credentials.",
("Verify a handshake","Open Settings → Privacy & security → Check GitHub TLS. This connects directly to github.com over port 443, checks the server certificate and displays the negotiated version, group and elapsed time. No provider key or transcript is included."),
("Hybrid key exchange",'<p>The <a href="https://rustls.dev/docs/rustls/manual/_05_defaults/index.html">Rustls AWS-LC provider</a> prefers <code>X25519MLKEM768</code>, which combines classical X25519 with ML-KEM-768. Both peers must support the group. A result of <code>TLSv1_3 · X25519</code> means that connection used classical key exchange.</p><p>This check describes one GitHub connection. It does not measure provider connections, signatures or local HTTP traffic. A different server or proxy can produce a different result.</p>'),
("Vault protection",'<p>New Windows entries use ChaCha20-Poly1305 with a random nonce and HKDF-SHA256 provider keys. Rune protects the random vault seed using <a href="https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata">Windows DPAPI</a> for the current login. It does not protect against other software running as that same user.</p>'),
("Recovery","Preserve vault.json and vault.dpapi together. Restoring a protected vault may require the original Windows account and computer. Without the protected seed Rune cannot decrypt protected entries. Avoid deleting or replacing the files. Revoke inaccessible credentials at their providers if needed."))

page(trust,"terms","Terms of use","Use this Windows preview for personal practice.",
("Practice and feedback","Review transcripts and model suggestions yourself. No verified score is produced. Do not base hiring decisions on recognition results, feedback, voice characteristics or timing."),
("Permission to share","Use material you have permission to share. Obtain permission before including anyone else’s voice. Avoid confidential information. Review the license and terms of every model or service you connect."),
("Distribution","The Rune workspace declares the MIT license. The preview is provided as is, without warranty. Dependencies and models may have separate terms. These notes describe the preview and do not replace third-party licenses."))

page(helpgroup,"troubleshooting","Troubleshooting","Start with the failing step. The microphone, model service and network use different checks.",
("No voice or microphone","Confirm the default Windows speaker and microphone, desktop microphone permission and English (US) speech components. Listen for the whole prompt before speaking. Close other apps using exclusive audio access and try a short sentence. If Windows blocks PowerShell or .NET speech components, check with the device administrator."),
("Orb is still","Turn on avatar motion in General. During practice, coral represents playback and blue represents microphone levels. The idle avatar is still. Use the text status to tell when to answer."),
("Model check fails","Verify the saved port using the API guide. A model-list check can succeed while generation fails. Select an installed text model and allow time for loading. On a low-memory computer, try a smaller model. Hardware recommendations and optional downloads do not change Windows Speech."),
("Key or TLS errors","Check the Windows clock, network and account. Avoid bypassing certificate verification. A missing vault.dpapi requires the original protected file. Check your provider’s model-list permission before rotating keys."),
("Report a problem",f'Include the version, selected mode and steps to reproduce in a <a href="{repo}/issues">GitHub issue</a>. Remove keys, personal answers and machine identifiers from logs and screenshots.'))

page(helpgroup,"shortcuts","Shortcuts and tools","Navigate the desktop without losing your place.",
("Keyboard shortcuts","<ul><li><kbd>Ctrl</kbd> + <kbd>1</kbd> Studio</li><li><kbd>Ctrl</kbd> + <kbd>2</kbd> Profiles</li><li><kbd>Ctrl</kbd> + <kbd>3</kbd> Models</li><li><kbd>Ctrl</kbd> + <kbd>4</kbd> or <kbd>Ctrl</kbd> + <kbd>,</kbd> General settings</li><li><kbd>Esc</kbd> Stop an active practice</li></ul>"),
("Device tools","Settings → Hardware summarizes detected resources. A simulated L4 profile is a preview, not a hardware upgrade. Downloads covers the optional runtime stack. Manage Ollama tags in Models. Diagnostics checks the separate voice gateway on loopback port 8765. An offline gateway does not stop Windows Speech."),
("Documentation","Use the sidebar book icon to return here. Press the slash key to search the guides. Choose a result to open a page or use its section links to copy a direct URL."))

page(helpgroup,"releases","Releases and builds","Windows Preview 3 adds a sidebar, model management, timed API checks and Windows account protection for new keys.",
("Update manually",f'End practice and quit the previous app. Verify the <a href="{release}">Preview 3 download</a> and extract it to a new folder. Profiles use the same Windows settings directory. Re-save older keys to upgrade them. Automatic update checks require a compatible feed and may report a missing manifest for a prerelease.'),
("Build from source",f"""<p>Use PowerShell 7, Git, the Rust 1.100.0 Windows GNU x64 toolchain and MSYS2 UCRT64 tools. The build script compiles the locked workspace and runs tests.</p><pre><code>git clone --branch v0.2.1-windows.3 {repo}.git
Set-Location open-interview/rune-desktop
$env:Path = "C:\\msys64\\ucrt64\\bin;" + $env:Path
./apps/desktop/scripts/build-windows.ps1</code></pre>"""),
("Test the binary","<pre><code>./apps/desktop/scripts/test-windows.ps1 -BinaryPath target/release-quick/open-interview-rune.exe</code></pre><p>The script generates synthetic WAV answers in a new temporary folder and checks the prompts, two answers and spoken feedback. This does not prove live microphone accuracy. The executable also accepts <code>--tls-check</code> for a GitHub handshake.</p>"))

def anchor(text):
    return re.sub('[^a-z0-9]+','-',text.lower()).strip('-')
def link(slug):
    return slug+'/' if slug else './'
def search_text(p):
    return re.sub('<[^>]+>',' ', ' '.join(p[2:4])+' '+' '.join(t+' '+body for t,body in p[4])).lower()
root.mkdir(exist_ok=True)
(root/'search.json').write_text(json.dumps([search_text(p) for p in pages],ensure_ascii=False),encoding="utf8")
for i,(group,slug,title,intro,sections) in enumerate(pages):
    path=root/slug
    path.mkdir(exist_ok=True)
    up='../' if slug else './'
    nav=''
    previous=None
    for j,(category,item,label,*_) in enumerate(pages):
        if category!=previous:
            nav+=f'<h3>{category}</h3>'
            previous=category
        current=' aria-current="page"' if j==i else ''
        nav+=f'<a href="{up}{link(item)}"{current}>{label}</a>'
    toc=article=''
    for head,body in sections:
        key=anchor(head)
        toc+=f'<a href="#{key}">{head}</a>'
        content=body if body.startswith(('<ul','<pre','<p>')) else f'<p>{body}</p>'
        article+=f'<section><h2 id="{key}"><a href="#{key}">{head}</a></h2>{content}</section>'
    foot=''
    for j,name in [(i-1,'← Previous'),(i+1,'Next →')]:
        if 0<=j<len(pages):
            target=pages[j]
            foot+=f'<a href="{up}{link(target[1])}"><small>{name}</small>{target[2]}</a>'
    (path/'index.html').write_text(f"""<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title} · Voice2Voice Docs</title><meta name="description" content="{escape(intro)}">
<link rel="icon" href="{up}../public/mark.svg"><link rel="stylesheet" href="{up}guide.css"><script defer src="{up}guide.js"></script>
</head><body>
<a class="skip" href="#article">Skip to guide</a>
<header><div class="bar"><a class="brand" href="{up}../"><img width="30" height="30" alt="" src="{up}../public/mark.svg">Voice2Voice</a><a class="docs" href="{up}">Docs</a>
<button id="browse" aria-controls="guides" aria-expanded="false">Menu</button><a class="repo" href="{repo}">GitHub ↗</a><a class="get" href="{up}../desktop.html#install">Download ↓</a></div></header>
<div class="layout"><nav id="guides" aria-label="Documentation">
<label><input id="search" type="search" autocomplete="off" placeholder="Search guides" aria-label="Search guides"><kbd>/</kbd></label>
<div role="status"></div>{nav}</nav>
<main id="article"><small>{group} &nbsp; / &nbsp; {"Rune Windows Preview 3" if slug else "Web and desktop"}</small><h1>{title}</h1>
<p class="intro">{intro}</p>{article}<footer>{foot}</footer></main>
<aside><small>On this page</small>{toc}<a class="source" href="{release}">Release notes ↗</a></aside></div>
</body></html>""",encoding="utf8",newline="\n")
print(len(pages),'guides')
