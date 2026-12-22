import { openEigenRol } from '../../services/boosts.js';
import { toonMijnRollen } from '../../services/panelen.js';
import { openVerificatie } from '../../services/verificatie.js';

export default [{ name: 'verifieer', execute: openVerificatie }, { name: 'mijnrollen', execute: toonMijnRollen }, { name: 'eigenrol', execute: openEigenRol }];
