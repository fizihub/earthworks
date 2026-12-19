/*
 * The scroll storyboard, shared by the page (captions) and the 3D world (camera).
 * Every number is progress through the pinned descent stage, from 0 at the top to 1 at the end.
 */

/**
 * Where each beat of the descent sits, as progress through the pinned stage (0 to 1).
 * Change a window here and both the words and the camera move with it.
 */
export const BEATS = {
  heroOut: [0.03, 0.085],
  search: [0.105, 0.145, 0.215, 0.25], // in from, in to, out from, out to
  down: [0.262, 0.298, 0.392, 0.425], // stays up through the clouds, so that pass is never wordless
  veil: [0.322, 0.364, 0.374, 0.402], // clouds close over the globe, then open over the city: 8% of the way, no more
  cut: 0.369, // globe hands over to the city, hidden inside the clouds
  miss: [0.43, 0.465, 0.875, 0.905],
  missSteps: [0.47, 0.572, 0.673, 0.774, 0.875], // the four misses, one after another
  fix: [0.915, 0.95],
  fixPins: 0.905,
};

/**
 * The altitude readout: [progress, kilometres]. It follows the camera's own height on the way
 * down (orbitLogAlt in scene.js, where 1 unit is the Earth's radius, 6,371 km).
 */
export const ALTITUDE = [
  [0, 17520],
  [0.14, 10300],
  [0.26, 5860],
  [0.335, 1270],
  [0.372, 250],
  [0.44, 9.5],
  [0.54, 2.4],
  [0.72, 1.1],
  [0.9, 0.6],
  [1, 0.45],
];
