// Règles de réservation des cartes ICOM / ICOMOS.
//
//  - Une réservation dure au plus 1 semaine (7 jours entre le retrait et la
//    restitution) : elle est alors confirmée immédiatement.
//  - Au-delà, c'est une demande exceptionnelle de prolongation : l'emprunteur la
//    justifie dans le champ « Commentaire » (obligatoire) et la réservation reste
//    « en attente » (carte bloquée) jusqu'à la décision des RH, dans la limite de
//    CARDS_MAX_DAYS_EXCEPTIONAL jours (91 = 13 semaines par défaut).
//  - Le retrait et la restitution se font un jour ouvré (ni week-end ni férié).
//  - Rappel par e-mail 1 jour ouvré avant la restitution.
//  Les durées se règlent dans .env : CARDS_MAX_DAYS (7) et CARDS_MAX_DAYS_EXCEPTIONAL (91).
//  Le motif « vacances / déplacement » n'est plus demandé (colonne reason conservée
//  pour l'historique des anciennes réservations).

const { parseDate, diffDays, addDays, isWorkingDay, previousWorkingDay, closedReason, longDateFr } = require('./workdays');

const KINDS = ['ICOM', 'ICOMOS'];
const REASONS = ['vacances', 'deplacement'];
const REASON_LABELS = { vacances: 'départ en vacances', deplacement: 'déplacement' };
const MAX_AHEAD_DAYS = 180; // pas de réservation plus de 6 mois à l'avance
const COMMENT_MAX_LENGTH = 1000;

function rules() {
  const int = (v, d) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : d);
  const maxDays = int(process.env.CARDS_MAX_DAYS, 7);
  return {
    maxDays,
    maxDaysExceptional: Math.max(maxDays, int(process.env.CARDS_MAX_DAYS_EXCEPTIONAL, 91)),
    maxAheadDays: MAX_AHEAD_DAYS,
  };
}

// Valide une période. Renvoie { error } ou { extended, needsApproval, days }
// (days = jours entre retrait et restitution). Au-delà d'une semaine, la demande
// n'est acceptée qu'avec un commentaire, et part en validation RH.
function validatePeriod({ startDate, endDate, comment }, today) {
  const r = rules();
  if (!parseDate(startDate) || !parseDate(endDate)) return { error: 'Les dates sont invalides.' };
  if (startDate < today) return { error: 'Le retrait ne peut pas être dans le passé.' };
  if (diffDays(today, startDate) > r.maxAheadDays) return { error: 'La réservation ne peut pas dépasser 6 mois à l\'avance.' };
  if (endDate < startDate) return { error: 'La restitution doit avoir lieu après le retrait.' };

  for (const [label, date] of [['Le retrait', startDate], ['La restitution', endDate]]) {
    const closed = closedReason(date);
    if (closed) return { error: `${label} doit avoir lieu un jour ouvré : le ${longDateFr(date)} est fermé (${closed.toLowerCase()}).` };
  }

  const days = diffDays(startDate, endDate);
  if (days <= r.maxDays) return { extended: false, needsApproval: false, days };

  // Durée exceptionnelle : à justifier, puis validée par les RH
  if (days > r.maxDaysExceptional) {
    return { error: `Même à titre exceptionnel, la durée ne peut pas dépasser ${r.maxDaysExceptional / 7} semaines.` };
  }
  if (!(comment && comment.trim())) {
    return { error: `Au-delà d'une semaine, il s'agit d'une demande exceptionnelle : justifiez-la dans le commentaire. Elle sera soumise à la validation des RH.` };
  }
  return { extended: true, needsApproval: true, days };
}

// Jour du rappel : le jour ouvré qui précède la restitution. Si ce jour tombe avant
// le retrait (réservation très courte), le rappel part le jour du retrait.
function reminderDateFor(startDate, endDate) {
  const before = previousWorkingDay(endDate);
  return before < startDate ? startDate : before;
}

module.exports = { KINDS, REASONS, REASON_LABELS, COMMENT_MAX_LENGTH, rules, validatePeriod, reminderDateFor, addDays, isWorkingDay };
