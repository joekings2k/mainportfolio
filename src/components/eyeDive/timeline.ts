/**
 * The whole shot, expressed as fractions of the pinned scroll distance.
 * Shared by the engine (camera) and the shaders (particles), so the two can
 * never drift apart.
 *
 *   words erode ─► face assembles ─► hold ─► dive into pupil ─► words again
 */
export const PIN_VIEWPORTS = 4;

export const TL = {
  /** Hero headline starts / finishes breaking apart. */
  erodeStart: 0.015,
  erodeEnd: 0.19,
  /** Flight time of one particle from headline to face. */
  flight: 0.19,
  /** Camera push into the eye. */
  diveStart: 0.49,
  diveEnd: 0.735,
  /** First / last glyph pixels of the About heading to be filled in. */
  landStart: 0.895,
  landEnd: 0.975,
  /** Flight time of one particle from the tunnel to the heading. */
  landing: 0.14,
  /** Page is black from here on (menu + cursor switch theme). */
  dark: 0.705,
  /** Real DOM heading takes over. */
  done: 0.992,
} as const;
