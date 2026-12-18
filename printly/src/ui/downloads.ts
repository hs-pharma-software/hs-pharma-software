/** The two apps offered on the website. The files are not in the repository:
 * they sit in public/downloads on this computer, and in the server's downloads
 * folder when deployed (docs/04-operations.md). Update these after each build. */
export const ANDROID = {
  file: "/downloads/PrintLey-Android-1.9.0.apk",
  version: "1.9.0",
  size: "129 MB",
  needs: "Android 7 or newer",
};

export const WINDOWS = {
  file: "/downloads/PrintLey-Shop-Setup-0.3.20.exe",
  version: "0.3.20",
  size: "120 MB",
  needs: "Windows 10 or 11",
};
