use super::*;
use std::{
    os::windows::process::CommandExt,
    process::{Command, Stdio},
};
pub const SUITE: &str = "chacha20poly1305-hkdf-sha256-v2+dpapi";
type Seed = Zeroizing<[u8; KEY_LEN]>;

fn transform(bytes: &[u8], protect: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    // Use binary pipes so the seed never appears in arguments, logs or environment variables.
    let root = std::env::var_os("SystemRoot").ok_or("Missing Windows directory")?;
    let script = r#"$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$mem=[IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($mem)
$source=$mem.ToArray()
try {
    $result=[Security.Cryptography.ProtectedData]::OPERATION($source, $null, 'CurrentUser')
    [Console]::OpenStandardOutput().Write($result,0,$result.Length)
} finally {
    [Array]::Clear($source,0,$source.Length)
    if ($result) { [Array]::Clear($result,0,$result.Length) }
    $mem.Dispose()
}"#
    .replace("OPERATION", if protect { "Protect" } else { "Unprotect" });
    let err = "Could not access Windows data protection.";
    let mut child =
        Command::new(Path::new(&root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| err)?;
    let sent = child.stdin.take().ok_or(err)?.write_all(bytes);
    let output = child.wait_with_output().map_err(|_| err)?;
    let result = Zeroizing::new(output.stdout);
    if sent.is_err() || !output.status.success() || result.is_empty() {
        return Err(err.into());
    }
    Ok(result)
}

pub fn load(path: &Path) -> Option<Seed> {
    let wrapped = fs::read(path.with_extension("dpapi")).ok()?;
    let plain = transform(&wrapped, false).ok()?;
    <[u8; KEY_LEN]>::try_from(&plain[..])
        .ok()
        .map(Zeroizing::new)
}

impl ByokVault {
    pub(super) fn protected_seed(&mut self) -> Result<&Seed, String> {
        if self.protected.is_none() {
            if self
                .state
                .providers
                .values()
                .any(|e| e.key_cipher.as_deref() == Some(SUITE))
            {
                return Err("Restore vault.dpapi under the original Windows account.".into());
            }
            let seed = Zeroizing::new(random_bytes::<KEY_LEN>()?);
            let wrapped = transform(&seed[..], true)?;
            if let Some(parent) = self.path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut file=OpenOptions::new().write(true).create_new(true).open(self.path.with_extension("dpapi"))
                .map_err(|_|"Cannot create account key. Check permissions or restore the original account.")?;
            file.write_all(&wrapped)
                .and_then(|_| file.sync_all())
                .map_err(|e| e.to_string())?;
            self.protected = Some(seed);
        }
        self.protected
            .as_ref()
            .ok_or("Windows account key unavailable".into())
    }
}
