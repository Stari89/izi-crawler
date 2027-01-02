import { describe, expect, it } from 'vitest';
import {
  PLACE_NAME_MAX_LENGTH,
  changeVenueRequestSchema,
  distanceMeters,
  placeInputSchema,
} from './index';

const id = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const place = { id, name: 'Pri Mari', lat: 46.0511, lng: 14.5051, accuracyM: 12.5 };
const ok = (value: unknown) => placeInputSchema.safeParse(value).success;

describe('placeInputSchema', () => {
  it('takes a place with a position and one without', () => {
    expect(ok(place)).toBe(true);
    expect(ok({ ...place, accuracyM: null })).toBe(true);
    expect(ok({ ...place, lat: null, lng: null, accuracyM: null })).toBe(true);
  });
  it('trims the name, and takes 1 to 60 characters of it', () => {
    expect(placeInputSchema.parse({ ...place, name: '  Klet  ' }).name).toBe('Klet');
    expect(ok({ ...place, name: '   ' })).toBe(false);
    expect(ok({ ...place, name: '🍺'.repeat(PLACE_NAME_MAX_LENGTH) })).toBe(true);
    expect(ok({ ...place, name: 'a'.repeat(PLACE_NAME_MAX_LENGTH + 1) })).toBe(false);
    expect(ok({ ...place, name: 'a\u0000b' })).toBe(false);
    expect(ok({ ...place, name: 'a\ud83d' })).toBe(false);
  });
  it('refuses half a position, and an accuracy with none', () => {
    expect(ok({ ...place, lat: null })).toBe(false);
    expect(ok({ ...place, lng: null })).toBe(false);
    expect(ok({ ...place, lat: null, lng: null })).toBe(false);
  });
  it('refuses a position off the globe and a number that is none', () => {
    expect(ok({ ...place, lat: 90.1 })).toBe(false);
    expect(ok({ ...place, lat: -90.1 })).toBe(false);
    expect(ok({ ...place, lng: 180.1 })).toBe(false);
    expect(ok({ ...place, lng: -180.1 })).toBe(false);
    expect(ok({ ...place, accuracyM: -1 })).toBe(false);
    expect(ok({ ...place, lat: Number.NaN })).toBe(false);
    expect(ok({ ...place, accuracyM: Number.POSITIVE_INFINITY })).toBe(false);
    expect(ok({ ...place, lat: '46' })).toBe(false);
  });
  it('refuses a key a place does not have, and a missing one', () => {
    expect(ok({ ...place, source: 'osm' })).toBe(false);
    expect(ok({ ...place, accuracyM: undefined })).toBe(false);
    expect(ok({ id: place.id, name: place.name, lat: null, lng: null })).toBe(false);
  });
});

describe('distanceMeters', () => {
  it('is zero between a point and itself', () => {
    expect(distanceMeters(place, place)).toBe(0);
  });
  it('measures a short distance to within a metre', () => {
    // 0.00045 degrees of latitude are about 50 m anywhere.
    const north = { lat: place.lat + 0.00045, lng: place.lng };
    expect(distanceMeters(place, north)).toBeGreaterThan(49.5);
    expect(distanceMeters(place, north)).toBeLessThan(50.5);
    expect(distanceMeters(north, place)).toBeCloseTo(distanceMeters(place, north), 9);
  });
  it('measures a degree of longitude shorter away from the equator', () => {
    const onEquator = distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
    const inLjubljana = distanceMeters({ lat: 46, lng: 14 }, { lat: 46, lng: 15 });
    expect(Math.round(onEquator / 1000)).toBe(111);
    expect(Math.round(inLjubljana / 1000)).toBe(77);
  });
  it('measures half the globe between opposite points', () => {
    expect(Math.round(distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 180 }) / 1000)).toBe(20015);
  });
});

describe('changeVenueRequestSchema', () => {
  const takes = (value: unknown) => changeVenueRequestSchema.safeParse(value).success;
  it('takes a place in the shape a check-in sends it, and trims its name', () => {
    expect(changeVenueRequestSchema.parse({ place: { ...place, name: ' Klet ' } })).toEqual({
      place: { ...place, name: 'Klet' },
    });
    expect(takes({ place: { ...place, lat: null, lng: null, accuracyM: null } })).toBe(true);
  });
  it('refuses no place, a place that is none, and a key it does not have', () => {
    expect(takes({})).toBe(false);
    expect(takes({ place: null })).toBe(false);
    expect(takes({ place: { ...place, name: '' } })).toBe(false);
    expect(takes({ place: { ...place, id: 'nope' } })).toBe(false);
    expect(takes({ place, checkInId: id })).toBe(false);
    expect(takes({ place: { ...place, sameAs: id } })).toBe(false);
  });
});
