import base64
import fcntl
import getpass
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import warnings
from pathlib import Path


BASE = Path("/opt/quotation-crm")
ENV = BASE / ".env"
RUNTIME = BASE / "runtime"
SERVICE = "p3q-quotation.service"
MAILBOX = "connect@p3q.in"
VERIFY = '''
import {createMailer} from "./current/src/mail.js";
try {
  await createMailer(process.env).verify();
} catch (error) {
  console.error("Hostinger SMTP verification failed: " + (error.code || error.name));
  process.exitCode = 1;
}
'''


def private_file(text):
    fd, name = tempfile.mkstemp(prefix="mail-config-", dir=RUNTIME)
    path = Path(name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(text)
        return path
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def restart_and_check():
    subprocess.run(["sudo", "-n", "systemctl", "restart", SERVICE], check=True)
    for _ in range(15):
        try:
            with urllib.request.urlopen("http://127.0.0.1:8181/api/health", timeout=2) as response:
                if response.status == 200:
                    return
        except (OSError, urllib.error.URLError):
            time.sleep(0.3)
    raise RuntimeError("The quotation service did not pass its health check.")


def main():
    if not sys.stdin.isatty() or not (BASE / ".quotation-owned").is_file():
        sys.exit("Run this command from an interactive SSH session on the quotation host.")
    print("P3Q Operations will use Hostinger SMTP for welcome emails and sign-in codes.")
    print("Enter the Hostinger mailbox password when prompted. Typing is hidden.")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        password = getpass.getpass(MAILBOX + " password: ")
    if not password:
        sys.exit("No password entered. Mail settings are unchanged.")

    with (RUNTIME / "deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        original = ENV.read_text(encoding="utf-8")
        mail_keys = ("SMTP_HOST=", "SMTP_USER=", "SMTP_APP_PASSWORD=", "SMTP_PASSWORD_B64=")
        lines = [line for line in original.splitlines() if not line.startswith(mail_keys)]
        lines.extend([
            "SMTP_HOST=smtp.hostinger.com",
            "SMTP_USER=" + MAILBOX,
            "SMTP_PASSWORD_B64=" + base64.b64encode(password.encode("utf-8")).decode("ascii"),
        ])
        candidate = private_file("\n".join(lines) + "\n")
        try:
            verified = subprocess.run([
                "/usr/bin/node", "--env-file=" + str(candidate), "--input-type=module", "-e", VERIFY
            ], cwd=BASE, timeout=40)
            if verified.returncode:
                sys.exit("SMTP could not sign in. Mail settings were not changed.")

            candidate.replace(ENV)
            try:
                restart_and_check()
            except BaseException:
                rollback = private_file(original)
                try:
                    rollback.replace(ENV)
                    restart_and_check()
                finally:
                    rollback.unlink(missing_ok=True)
                raise
        finally:
            candidate.unlink(missing_ok=True)
    print("Hostinger SMTP authenticated. P3Q now sends from " + MAILBOX + ".")


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, subprocess.SubprocessError, getpass.GetPassWarning) as error:
        sys.exit("Setup stopped: " + type(error).__name__ + ". Check the quotation service status.")
