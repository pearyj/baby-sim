import { RACE_GENDER_IMAGE_MAP } from '../constants/contants';

const sampleUrls = new Set(Object.values(RACE_GENDER_IMAGE_MAP).flatMap(genders => Object.values(genders).flat()));
export function isSamplePortrait(image: { imageKind?: 'sample' | 'generated'; imageUrl?: string }): boolean {
  if (image.imageKind) return image.imageKind === 'sample';
  return !!image.imageUrl && sampleUrls.has(image.imageUrl);
}
