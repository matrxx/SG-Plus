-- 007 : traitement des demandes par le service destinataire, depuis l'e-mail.
--
-- L'e-mail envoyé au service contient des boutons « Je prends en charge » et
-- « Marquer comme traitée ». Chaque bouton est un lien signé propre à la
-- demande (seule l'empreinte du jeton est stockée, comme pour les mots de
-- passe oubliés) : pas besoin de compte pour le service.
--
-- Migration purement additive : aucune donnée existante n'est modifiée.

ALTER TABLE requests ADD COLUMN IF NOT EXISTS taken_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS taken_by TEXT;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS treated_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS treated_by TEXT;

-- Un jeton par e-mail envoyé. `part` renseigné = e-mail partiel (ex. partie
-- informatique d'une arrivée) : il ne permet que de signaler sa partie faite.
CREATE TABLE IF NOT EXISTS request_action_tokens (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    part VARCHAR(50),
    recipients TEXT,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_action_tokens_request ON request_action_tokens(request_id);

-- Historique du traitement (prise en charge, partie faite, traitée…).
CREATE TABLE IF NOT EXISTS request_events (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
    action VARCHAR(30) NOT NULL,
    part VARCHAR(50),
    actor TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_request_events_request ON request_events(request_id, created_at);
