// Grass distances in metres. The tiller sward is grown to GRASS_RADIUS; a
// sparser analytic far layer continues to GRASS_FAR and shrinks from
// GRASS_FAR_FADE. From GRASS_BLEND the blades and the turf converge on the
// sward's mean reflectance and an upward normal.
export const GRASS_RADIUS = 40, GRASS_NEAR_SPLIT = 36, GRASS_FAR = 75, GRASS_FAR_FADE = 56, GRASS_BLEND = 9;
