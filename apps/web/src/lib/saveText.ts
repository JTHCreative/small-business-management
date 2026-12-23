import { androidSaveFile, isAndroidApp } from "./android";

/** Gives the person a text file: a download in the browser, a "save to" screen in the Android app. */
export async function saveText(name: string, type: string, text: string): Promise<void> {
  // Inside the Android app a download link does nothing.
  if (isAndroidApp) return androidSaveFile(name, type, text);
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
