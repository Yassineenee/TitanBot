import { openEigenRol } from '../../services/boosts.js';
import { toonMijnRollen } from '../../services/panelen.js';

export default [{ name: 'mijnrollen', execute: toonMijnRollen }, { name: 'eigenrol', execute: openEigenRol }];
