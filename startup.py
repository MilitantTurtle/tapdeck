"""The "Start with Windows" shortcut (Startup folder), for the tray menu and the setup wizard."""
import os
import subprocess

import paths

LNK = os.path.join(os.environ.get("APPDATA", ""), r"Microsoft\Windows\Start Menu\Programs\Startup\TapDeck.lnk")
RUNONCE_KEY = r"Software\Microsoft\Windows\CurrentVersion\RunOnce"
RUNONCE_NAME = "TapDeckSetupResume"
CREATE_NO_WINDOW = 0x08000000


def is_on():
    return os.path.exists(LNK)


def set_resume_once(on):
    """Schedule (or cancel) a one-time launch of TapDeck on next Windows sign-in to resume the setup wizard."""
    try:
        import winreg
    except ImportError:
        return False
    try:
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUNONCE_KEY) as k:
            if on:
                cmd = " ".join('"%s"' % a for a in paths.launch_command() + ["--resume-setup"])
                winreg.SetValueEx(k, RUNONCE_NAME, 0, winreg.REG_SZ, cmd)
                return True
            try:
                winreg.DeleteValue(k, RUNONCE_NAME)
            except FileNotFoundError:
                pass
            return False
    except OSError:
        return False


def set_on(on):
    if not on:
        if os.path.exists(LNK):
            os.remove(LNK)
        return False
    cmd = paths.launch_command()
    args = " ".join('"%s"' % a for a in cmd[1:])
    icon = os.path.join(paths.WEB, "icon.ico")

    def q(s):
        return "'" + s.replace("'", "''") + "'"
    ps = ("$s = (New-Object -ComObject WScript.Shell).CreateShortcut(%s); $s.TargetPath = %s; $s.Arguments = %s; "
          "$s.WorkingDirectory = %s; $s.IconLocation = %s; $s.Description = 'TapDeck tablet control deck'; $s.Save()"
          % (q(LNK), q(cmd[0]), q(args), q(os.path.dirname(cmd[0]) if paths.FROZEN else paths.APP), q(icon)))
    subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps], creationflags=CREATE_NO_WINDOW,
                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
    if not os.path.exists(LNK):
        raise RuntimeError("Couldn't create the Startup shortcut")
    return True
