"""Send pending reminders locally while the Python server is running."""

import base64
from datetime import datetime
from html import escape
import os
from pathlib import Path
import subprocess
from threading import Event, Thread


TOAST_GROUP = "hello-secretary"
TOAST_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
try {
    [Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
    [Windows.UI.Notifications.ToastNotification,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime] | Out-Null
    $appIds = @(
        'Microsoft.WindowsTerminal_8wekyb3d8bbwe!App',
        '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    )
    $notifier = $null
    foreach ($appId in $appIds) {
        try {
            $candidate = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
            $setting = $candidate.GetType().GetProperty('Setting').GetValue($candidate)
            if ($setting -eq 'Enabled') {
                $notifier = $candidate
                break
            }
        } catch {
            continue
        }
    }
    if ($null -eq $notifier) {
        throw 'No enabled Windows notification sender found for Windows Terminal or Windows PowerShell.'
    }
    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xml.LoadXml($env:HELLO_SECRETARY_TOAST_XML)
    $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
    $toast.Tag = $env:HELLO_SECRETARY_TOAST_TAG
    $toast.Group = $env:HELLO_SECRETARY_TOAST_GROUP
    $notifier.Show($toast)
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
"""


def send_windows_toast(reminder, late):
    if os.name != "nt":
        raise RuntimeError("系统提醒需要 Windows。")
    title = "小秘书 · 补发提醒" if late else "小秘书 · 提醒"
    message = f"{reminder['title']}（计划 {reminder['date']} {reminder['time']}）"
    xml = (
        '<toast><visual><binding template="ToastGeneric">'
        f"<text>{escape(title)}</text><text>{escape(message)}</text>"
        "</binding></visual></toast>"
    )
    env = {
        **os.environ,
        "HELLO_SECRETARY_TOAST_XML": xml,
        "HELLO_SECRETARY_TOAST_TAG": reminder["id"][:16],
        "HELLO_SECRETARY_TOAST_GROUP": TOAST_GROUP,
    }
    powershell = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    encoded = base64.b64encode(TOAST_SCRIPT.encode("utf-16le")).decode("ascii")
    process = subprocess.run(
        [str(powershell), "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        env=env, capture_output=True, encoding="utf-8", errors="replace", timeout=6,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    if process.returncode:
        raise RuntimeError(process.stderr.strip() or "Windows 系统提醒发送失败。")


class ReminderService:
    def __init__(self, business, sender=send_windows_toast, interval=10):
        self.business = business
        self.sender = sender
        self.interval = interval
        self.started = datetime.now()
        self.last_error = ""
        self._stop = Event()
        self._thread = None

    def start(self):
        if self._thread is not None and self._thread.is_alive():
            return
        self.started = datetime.now()
        self._stop.clear()
        self._thread = Thread(target=self._run, name="secretary-reminders", daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()
        if self._thread is not None:
            self._thread.join()

    def _run(self):
        while not self._stop.is_set():
            try:
                self.poll()
            except Exception as exc:
                self.last_error = str(exc)
            self._stop.wait(self.interval)

    def poll(self, now=None):
        now = now or datetime.now()
        reminders = self.business.query("reminders", end=now.date().isoformat())["items"]
        delivered = 0
        self.last_error = ""
        for reminder in reminders:
            if self._stop.is_set():
                break
            if reminder["status"] != "pending":
                continue
            try:
                delivered += self.business.deliver_reminder(reminder["id"], now, self.started, self.sender)
            except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
                self.last_error = str(exc)
        return delivered
