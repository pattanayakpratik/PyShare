"""Helper for the "Windows App" job in .github/workflows/ci.yml.

  app_release.py next            print the version to release (nothing when the app didn't change since the last release)
  app_release.py stamp 5.0.1     write that version into the app, the EXE details and the installer
  app_release.py notes 5.0.1     print the release notes
  app_release.py zip 5.0.1       build dist/PyShare-v5.0.1-Universal.zip (runs from source on macOS / Linux / Windows)

Version: APP_VERSION in backend/main.py when it is newer than the last release (a planned version such as 5.0.0),
otherwise the last release + 0.0.1. So nobody has to remember to raise it for the app to ship.
"""
import os
import re
import subprocess
import sys
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
APP_PATHS = ["backend", "frontend", "installer", "run.py", "requirements.txt"]
UNIVERSAL_PATHS = ["run.py", "requirements.txt", "README.md", "LICENSE", "backend", "frontend", "assets"]


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True, encoding="utf-8").stdout


def read(path):
    with open(os.path.join(ROOT, path), encoding="utf-8", newline="") as f:
        return f.read()


def parse(version):
    return tuple(int(n) for n in version.split("."))


def last_release():
    tags = [t for t in git("tag").split() if re.fullmatch(r"v\d+\.\d+\.\d+", t)]
    return max(tags, key=lambda t: parse(t[1:])) if tags else None


def next_version(planned, last, changed):
    """The version to release, or '' when there is nothing new to ship."""
    if last is None or parse(planned) > parse(last):
        return planned
    if not changed:
        return ""
    major, minor, patch = parse(last)
    return f"{major}.{minor}.{patch + 1}"


def app_version():
    return re.search(r'^APP_VERSION = "(\d+\.\d+\.\d+)"', read("backend/main.py"), re.M).group(1)


def stamp_text(path, text, version):
    commas = ", ".join(version.split("."))
    rules = {
        "backend/main.py": [(r'^(APP_VERSION = ")[\d.]+(")', rf"\g<1>{version}\g<2>", 1)],
        "backend/version_info.txt": [
            (r"((?:filevers|prodvers)=\()\d+, \d+, \d+(, 0\))", rf"\g<1>{commas}\g<2>", 2),
            (r"('(?:FileVersion|ProductVersion)', ')\d+\.\d+\.\d+(\.0')", rf"\g<1>{version}\g<2>", 2)],
        "installer/pyshare_installer.iss": [
            (r'(#define MyAppVersion ")[\d.]+(")', rf"\g<1>{version}\g<2>", 1),
            (r"(VersionInfoVersion=)\d+\.\d+\.\d+(\.0)", rf"\g<1>{version}\g<2>", 1)],
    }[path]
    for pattern, new, expected in rules:
        text, count = re.subn(pattern, new, text, flags=re.M)
        if count != expected:
            raise SystemExit(f"{path}: expected {expected} match(es) for {pattern}, found {count}")
    return text


VERSION_FILES = ["backend/main.py", "backend/version_info.txt", "installer/pyshare_installer.iss"]


def stamp(version):
    parse(version)
    for path in VERSION_FILES:
        text = stamp_text(path, read(path), version)
        with open(os.path.join(ROOT, path), "w", encoding="utf-8", newline="") as f:
            f.write(text)


def notes(version):
    """The README's "What's New in vX" section, otherwise the features and fixes since the last release."""
    readme = read("README.md").replace("\r\n", "\n")
    section = re.search(rf"^## [^\n]*What's New in v{re.escape(version)}\n(.*?)(?=^---$|^## )", readme, re.M | re.S)
    if section:
        body = section.group(1).strip()
    else:
        last = last_release()
        log = git("log", "--no-merges", "--format=%s", f"{last}..HEAD" if last else "HEAD", "--", *APP_PATHS)
        items = [re.match(r"(feat|fix|perf|security)(?:\([^)]*\))?!?: (.+)", line) for line in log.splitlines()]
        body = "\n".join(f"- {m.group(2)[0].upper()}{m.group(2)[1:]}" for m in items if m) or "- Small improvements"
    return f"""## What's new in PyShare v{version}

{body}

## Downloads

- **PyShare-Setup-v{version}.exe**: Windows installer (recommended). Installs over an older version.
- **PyShare.exe** / **PyShare.zip**: portable, no installation.
- **PyShare-v{version}-Universal.zip**: runs from source on macOS, Linux and Windows (Python 3.10+).

If Windows SmartScreen shows a warning, click **More info**, then **Run anyway**.
"""


def universal_zip(version):
    os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
    out = os.path.join(ROOT, "dist", f"PyShare-v{version}-Universal.zip")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for path in git("ls-files", "-z", "--", *UNIVERSAL_PATHS).split("\0"):
            if path:
                z.write(os.path.join(ROOT, path), path)
    return out


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    command, args = sys.argv[1], sys.argv[2:]
    if command == "next":
        last = last_release()
        changed = bool(last) and bool(git("diff", "--name-only", last, "HEAD", "--", *APP_PATHS).strip())
        print(next_version(app_version(), last and last[1:], changed))
    elif command == "stamp":
        stamp(args[0])
    elif command == "notes":
        print(notes(args[0]))
    elif command == "zip":
        print(universal_zip(args[0]))
    else:
        raise SystemExit(__doc__)
