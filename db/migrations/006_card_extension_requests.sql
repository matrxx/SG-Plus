-- 006 : commentaire sur les réservations de cartes ICOM / ICOMOS et demandes
-- exceptionnelles de prolongation soumises à la validation des RH.
--
--  - comment : texte libre saisi par l'emprunteur (sert à justifier une
--    demande exceptionnelle de durée plus longue que la durée autorisée).
--  - status 'pending' : demande de prolongation en attente des RH. La carte
--    est réservée (indisponible pour les autres) sur toute la période demandée.
--  - status 'refused' : demande refusée par les RH (la carte est libérée).

ALTER TABLE card_reservations ADD COLUMN IF NOT EXISTS comment TEXT;
ALTER TABLE card_reservations ADD COLUMN IF NOT EXISTS needs_approval BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE card_reservations ADD COLUMN IF NOT EXISTS decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE card_reservations ADD COLUMN IF NOT EXISTS decided_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE card_reservations ADD COLUMN IF NOT EXISTS decision_note TEXT;

ALTER TABLE card_reservations DROP CONSTRAINT IF EXISTS card_reservations_status_check;
ALTER TABLE card_reservations ADD CONSTRAINT card_reservations_status_check
    CHECK (status IN ('pending', 'active', 'returned', 'cancelled', 'refused'));

CREATE INDEX IF NOT EXISTS idx_card_res_pending ON card_reservations(created_at) WHERE status = 'pending';
