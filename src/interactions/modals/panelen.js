import { bewaarEigenRol } from '../../services/boosts.js';
import { maakTicket } from '../../services/panelen.js';
import { rondVerificatieAf } from '../../services/verificatie.js';

export default [{ name: 'verifieer_modal', execute: rondVerificatieAf }, { name: 'eigenrol_modal', execute: bewaarEigenRol }, { name: 'ticketkeuze_modal', execute: maakTicket }];
