// Clipboard is deprecated in react-native core but still ships its Android native module in
// 0.76, so it works without adding a dependency. Share opens the system sheet (Gemini app, etc.).
import {Clipboard, Platform, Share, ToastAndroid} from 'react-native';

export async function getClipboardText(): Promise<string> {
  return Clipboard.getString();
}

export function copyText(
  text: string,
  message = 'Prompt copied. Paste it into any AI app.',
) {
  Clipboard.setString(text);
  if (Platform.OS === 'android') {
    ToastAndroid.show(message, ToastAndroid.SHORT);
  }
}

export function shareText(text: string, title = 'Study prompt') {
  return Share.share({message: text, title}).catch(() => undefined);
}
