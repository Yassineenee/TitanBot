import { openEigenRol } from '../../services/boosts.js';
import { toonMijnRollen } from '../../services/panelen.js';
import { knopOpen } from '../../services/antiraid.js';
import { openVerificatie } from '../../services/verificatie.js';
import { knopMijnInvites } from '../../services/uitnodigingen.js';

export default [{ name: 'mijninvites', execute: knopMijnInvites }, { name: 'raidopen', execute: knopOpen }, { name: 'verifieer', execute: openVerificatie }, { name: 'mijnrollen', execute: toonMijnRollen }, { name: 'eigenrol', execute: openEigenRol }];
