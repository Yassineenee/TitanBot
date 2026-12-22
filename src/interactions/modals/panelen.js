import { bewaarEigenRol } from '../../services/boosts.js';
import { maakTicket } from '../../services/panelen.js';

export default [{ name: 'eigenrol_modal', execute: bewaarEigenRol }, { name: 'ticketkeuze_modal', execute: maakTicket }];
