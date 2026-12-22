/**
 * Path names as text, the way POSIX and Windows read them, without the runtime's path module: core runs where there
 * is none. Only what core needs: normalizing a relative path, its folder, and whether a path is rooted on Windows.
 */

/** The Windows root a path starts with (`C:\`, `C:`, `\\server\share\`, `\`, `/`), or "" for a relative path. */
export function windowsRoot(path: string): string {
  const unc = /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+[\\/]?/.exec(path);
  if (unc) return unc[0];
  const drive = /^[a-zA-Z]:[\\/]?/.exec(path);
  if (drive) return drive[0];
  return /^[\\/]/.test(path) ? path[0] : "";
}

/** POSIX `normalize`: `.` segments and repeated slashes go, `..` takes its parent with it, a trailing slash stays. */
export function posixNormalize(path: string): string {
  if (path === "") return ".";
  const absolute = path.startsWith("/");
  const trailing = path.endsWith("/");
  const out: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else if (!absolute) out.push("..");
      continue;
    }
    out.push(segment);
  }
  let result = out.join("/");
  if (absolute) result = `/${result}`;
  if (result === "") return absolute ? "/" : ".";
  return trailing && !result.endsWith("/") ? `${result}/` : result;
}

/** POSIX `dirname`: the path without its last segment; `.` for a bare name, `/` for a file at the root. */
export function posixDirname(path: string): string {
  if (path === "") return ".";
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end--;
  const slash = path.lastIndexOf("/", end - 1);
  if (slash === -1) return ".";
  if (slash === 0) return "/";
  // POSIX leaves a root of exactly two slashes as it is.
  if (slash === 1 && path.startsWith("/")) return "//";
  return path.slice(0, slash);
}

/**
 * A path's last name, trailing slashes aside, as the platform reads it: `shop` of `/code/shop/`, and on Windows of
 * `C:\code\shop` too. On POSIX a backslash is part of a name (`team\repo` of `/work/team\repo`).
 */
export function lastName(path: string, windows: boolean): string {
  return path.split(windows ? /[\\/]+/ : /\/+/).findLast(Boolean) ?? path;
}

/** A Windows root as one key: either slash, repeated ones as one (`\\server\\share\\` and `//server//share/` alike). */
function windowsRootKey(root: string): string {
  const unc = /^[\\/]{2}[^\\/]/.test(root);
  const key = root.replace(/[\\/]+/g, "/").replace(/\/$/, "");
  return unc ? `/${key}` : key;
}

/** An absolute path as one folder's key: `.`, `..`, repeated and trailing slashes aside, on Windows either slash and any case. */
export function folderKey(path: string, windows: boolean): string {
  const trim = (normal: string) => (normal.length > 1 ? normal.replace(/\/$/, "") : normal);
  if (!windows) return trim(posixNormalize(path));
  const root = windowsRoot(path);
  const rest = posixNormalize(`/${path.slice(root.length).replace(/\\/g, "/")}`);
  return (windowsRootKey(root) + trim(rest)).toLowerCase();
}

/**
 * Whether two absolute paths name one folder, as the platform reads them: on Windows Git names the open repository
 * `C:/code/shop` while the settings have `C:\code\shop`, and a letter's case doesn't matter.
 */
export function samePath(a: string, b: string, windows: boolean): boolean {
  return a === b || folderKey(a, windows) === folderKey(b, windows);
}
