import * as ImagePicker from 'expo-image-picker';
import type { Picked } from './services';

// JPEG-compatible output (iOS HEIC -> JPEG). EXIF not requested; server strips metadata anyway.
const OPTS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'], quality: 0.9, exif: false,
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
};

export async function pickFromGallery(): Promise<Picked | null> {
  const r = await ImagePicker.launchImageLibraryAsync(OPTS);
  return r.canceled ? null : r.assets[0];
}
export async function takePhoto(): Promise<Picked | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) throw new Error('Camera permission denied');
  const r = await ImagePicker.launchCameraAsync(OPTS);
  return r.canceled ? null : r.assets[0];
}
