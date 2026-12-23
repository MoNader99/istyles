import { Directory, File, Paths } from 'expo-file-system';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import { assetUrl, authHeaders } from './api';

/** File extension from the first bytes, so Photos gets a name that matches the content. */
function extFor(b: Uint8Array) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'png';
  if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return 'jpg';
}

/**
 * Saves one of the user's private images (a try-on result) to their photo library. Asks only for add-only access,
 * the first time, at the moment they tap Save. The temporary download is removed afterwards.
 */
export async function saveToPhotos(assetId: string): Promise<void> {
  const perm = await requestPermissionsAsync(true);
  if (!perm.granted) throw new Error('Photo access is off. Allow “Add photos only” for I Styles in Settings › Privacy › Photos.');
  const dir = new Directory(Paths.cache, 'to-photos');
  if (dir.exists) dir.delete();
  dir.create({ intermediates: true });
  const tmp = await File.downloadFileAsync(assetUrl(assetId), new File(dir, 'download'), { headers: authHeaders() });
  const named = new File(dir, `I Styles ${assetId.slice(0, 8)}.${extFor((await tmp.bytes()).subarray(0, 12))}`);
  tmp.move(named);
  try { await Asset.create(named.uri); } finally { if (dir.exists) dir.delete(); }
}
