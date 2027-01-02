import { z } from 'zod';
import { idSchema } from './ids';
import { PLACE_NAME_MAX_LENGTH } from './limits';
import { isStorableText } from './text';

/** 1 to 60 characters after trimming, counted in code points as a person's name is. */
export const placeNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(PLACE_NAME_MAX_LENGTH)
  .refine(isStorableText, 'The name has a character that cannot be stored');

/**
 * A place as a device sends it, with a check-in: the ID the device made for it, its name, and the
 * position the device read when the place was made, or none. The latitude and the longitude come
 * together, and the accuracy (in metres, as the device reported it) only with them.
 */
export const placeInputSchema = z
  .strictObject({
    id: idSchema,
    name: placeNameSchema,
    lat: z.number().min(-90).max(90).nullable(),
    lng: z.number().min(-180).max(180).nullable(),
    accuracyM: z.number().nonnegative().nullable(),
  })
  .refine((place) => (place.lat === null) === (place.lng === null), {
    message: 'A position has a latitude and a longitude',
    path: ['lng'],
  })
  .refine((place) => place.lat !== null || place.accuracyM === null, {
    message: 'Only a position has an accuracy',
    path: ['accuracyM'],
  });
export type PlaceInput = z.infer<typeof placeInputSchema>;

export type Position = { lat: number; lng: number };

const EARTH_RADIUS_METERS = 6_371_008.8;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The distance between two positions along the Earth's surface (a sphere), in metres. */
export function distanceMeters(a: Position, b: Position): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}
