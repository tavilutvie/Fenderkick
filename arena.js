/*
 * Size of the arena, used by the physics, the graphics and the camera.
 * x runs across the pitch, z from goal to goal (player 1 defends the goal at z+).
 */
const ARENA = {
  halfX: 140, // inside of the side walls
  halfZ: 200, // goal lines
  wallHeight: 20,
  goalHalf: 60, // middle of the goal posts
  trench: 19, // depth of the pit behind the goal line
  margin: 36, // asphalt between the pitch and the stands
  poleX: 135, // floodlight poles, at x+-, z+-
  poleZ: 112,
  poleHeight: 74,
  spawnZ: 80, // where the cars start
};
