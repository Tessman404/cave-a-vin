"""Base de données SQLite de la cave."""

import re
import sqlite3
import threading
from datetime import datetime

TYPES_BOISSON = "CHECK (type_boisson IN ('vin', 'biere', 'spiritueux'))"
ANCIEN_CHECK_BOISSON = re.compile(r"CHECK\s*\(\s*type_boisson\s+IN\s*\(\s*'vin'\s*,\s*'biere'\s*\)\s*\)", re.I)

SCHEMA = """
CREATE TABLE IF NOT EXISTS rappels_fin (
    vin_id      INTEGER PRIMARY KEY REFERENCES vins(id) ON DELETE CASCADE,
    nombre      INTEGER NOT NULL DEFAULT 0,
    dernier     TEXT    NOT NULL,
    garde_fin   INTEGER
);

CREATE TABLE IF NOT EXISTS caves (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nom         TEXT    NOT NULL,
    rangees     INTEGER NOT NULL DEFAULT 0,
    colonnes    INTEGER NOT NULL DEFAULT 0,
    description TEXT    NOT NULL DEFAULT '',
    created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS vins (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nom           TEXT    NOT NULL,
    domaine       TEXT    NOT NULL DEFAULT '',
    appellation   TEXT    NOT NULL DEFAULT '',
    region        TEXT    NOT NULL DEFAULT '',
    pays          TEXT    NOT NULL DEFAULT 'France',
    couleur       TEXT    NOT NULL DEFAULT 'rouge',
    millesime     INTEGER,
    cepages       TEXT    NOT NULL DEFAULT '',
    format        TEXT    NOT NULL DEFAULT '75 cl',
    degre         REAL,
    prix_achat    REAL,
    valeur        REAL,
    fournisseur   TEXT    NOT NULL DEFAULT '',
    garde_debut   INTEGER,
    garde_apogee  INTEGER,
    garde_fin     INTEGER,
    accords       TEXT    NOT NULL DEFAULT '',
    notes         TEXT    NOT NULL DEFAULT '',
    photo         TEXT,
    favori        INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT    NOT NULL,
    updated_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS bouteilles (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    vin_id      INTEGER NOT NULL REFERENCES vins(id) ON DELETE CASCADE,
    cave_id     INTEGER REFERENCES caves(id) ON DELETE SET NULL,
    rangee      INTEGER,
    colonne     INTEGER,
    date_entree TEXT    NOT NULL,
    UNIQUE (cave_id, rangee, colonne)
);
CREATE INDEX IF NOT EXISTS idx_bouteilles_vin ON bouteilles(vin_id);

-- L'identifiant de bouteille reste dans l'historique même après sa sortie.
CREATE TABLE IF NOT EXISTS services_spiritueux (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    bouteille_id INTEGER NOT NULL,
    vin_id       INTEGER REFERENCES vins(id) ON DELETE SET NULL,
    vin_nom      TEXT NOT NULL,
    volume_ml    INTEGER NOT NULL CHECK (typeof(volume_ml) = 'integer' AND volume_ml > 0),
    date         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mouvements (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    vin_id      INTEGER REFERENCES vins(id) ON DELETE SET NULL,
    vin_nom     TEXT    NOT NULL,
    millesime   INTEGER,
    type        TEXT    NOT NULL CHECK (type IN ('entree', 'sortie')),
    quantite    INTEGER NOT NULL,
    raison      TEXT    NOT NULL DEFAULT '',
    note        REAL,
    commentaire TEXT    NOT NULL DEFAULT '',
    date        TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mouvements_vin ON mouvements(vin_id);

CREATE TABLE IF NOT EXISTS envies (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    nom        TEXT    NOT NULL,
    details    TEXT    NOT NULL DEFAULT '',
    fait       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS filtres (
    id INTEGER PRIMARY KEY,
    cave_id INTEGER NOT NULL REFERENCES caves(id) ON DELETE CASCADE,
    date TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reglages (
    cle    TEXT PRIMARY KEY,
    valeur TEXT NOT NULL
);
"""


def maintenant():
    return datetime.now().isoformat(timespec="seconds")


class Database:
    """Connexion unique protégée par un verrou : largement suffisant pour une cave."""

    def __init__(self, chemin):
        self.conn = sqlite3.connect(chemin, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.conn.execute("PRAGMA journal_mode = WAL")
        self.conn.executescript(SCHEMA)
        self._migrer()
        self.conn.commit()
        self.lock = threading.RLock()

    def _migrer(self):
        """Ajoute les colonnes apparues après la première version."""
        if "type_boisson" not in {r[1] for r in self.conn.execute("PRAGMA table_info(envies)")}:
            self.conn.execute("ALTER TABLE envies ADD COLUMN type_boisson TEXT "
                              "CHECK (type_boisson IN ('vin', 'biere', 'spiritueux'))")
        self._migrer_type_boisson()
        colonnes = {r[1] for r in self.conn.execute("PRAGMA table_info(vins)")}
        for nom, definition in (("code_barre", "TEXT NOT NULL DEFAULT ''"), ("photo_originale", "TEXT"),
                                ("garde_source", "TEXT NOT NULL DEFAULT ''"), ("garde_ia_debut", "INTEGER"),
                                ("garde_ia_apogee", "INTEGER"), ("garde_ia_fin", "INTEGER"), ("garde_ia_date", "TEXT"),
                                ("garde_ia_note", "TEXT NOT NULL DEFAULT ''"),
                                # valeur : « manuel » (corrigée à la main, l'IA n'y touche plus) ou « ia » (1.32)
                                ("valeur_source", "TEXT NOT NULL DEFAULT ''"), ("valeur_min", "REAL"),
                                ("valeur_max", "REAL"), ("valeur_date", "TEXT"),
                                ("note_perso", "TEXT NOT NULL DEFAULT ''"),  # rappel personnel (1.7.1)
                                ("note_date", "TEXT NOT NULL DEFAULT ''"),  # date de l'occasion (1.12)
                                ("note_rappel", "TEXT NOT NULL DEFAULT ''"),  # date pour laquelle on a déjà prévenu
                                ("type_boisson", f"TEXT NOT NULL DEFAULT 'vin' {TYPES_BOISSON}"),
                                ("style_biere", "TEXT NOT NULL DEFAULT ''"), ("date_limite", "TEXT"),
                                ("photo_verso", "TEXT"),  # photo de la contre-étiquette (1.29)
                                ("categorie_spiritueux", "TEXT NOT NULL DEFAULT ''"),
                                ("contenance_ml", "INTEGER CHECK (typeof(contenance_ml) = 'integer' AND contenance_ml > 0 OR contenance_ml IS NULL)")):
            if nom not in colonnes:
                self.conn.execute(f"ALTER TABLE vins ADD COLUMN {nom} {definition}")
        self.conn.execute("CREATE INDEX IF NOT EXISTS idx_vins_code_barre ON vins(code_barre)")
        # 1.29 : photos de l'étiquette et du verso d'une envie
        colonnes_envies = {r[1] for r in self.conn.execute("PRAGMA table_info(envies)")}
        for nom in ("photo", "photo_verso"):
            if nom not in colonnes_envies:
                self.conn.execute(f"ALTER TABLE envies ADD COLUMN {nom} TEXT")
        # 1.31 : fiche du vin lue sur l'étiquette (domaine, appellation, millésime…), en JSON
        if "fiche" not in colonnes_envies:
            self.conn.execute("ALTER TABLE envies ADD COLUMN fiche TEXT NOT NULL DEFAULT ''")
        colonnes_bouteilles = {r[1] for r in self.conn.execute("PRAGMA table_info(bouteilles)")}
        for nom, definition in (
            ("lot_biere", "TEXT"),
            ("ddm_lot", "TEXT"),
            ("date_ouverture", "TEXT"),
            ("volume_initial_ml", "INTEGER"),
            ("volume_restant_ml", """INTEGER CHECK (
                (date_ouverture IS NULL AND volume_initial_ml IS NULL AND volume_restant_ml IS NULL)
                OR (date_ouverture IS NOT NULL AND typeof(volume_initial_ml) = 'integer' AND volume_initial_ml > 0
                    AND typeof(volume_restant_ml) = 'integer' AND volume_restant_ml BETWEEN 0 AND volume_initial_ml)
            )"""),
        ):
            if nom not in colonnes_bouteilles:
                self.conn.execute(f"ALTER TABLE bouteilles ADD COLUMN {nom} {definition}")
        # 1.12 : de quoi annuler une sortie (bouteilles retirées et note effacée), avec l'heure de la sortie
        colonnes_mvt = {r[1] for r in self.conn.execute("PRAGMA table_info(mouvements)")}
        for nom, definition in (("annulation", "TEXT"), ("cree_le", "TEXT")):
            if nom not in colonnes_mvt:
                self.conn.execute(f"ALTER TABLE mouvements ADD COLUMN {nom} {definition}")
        # étagères (1.7) : une étagère est une cave rattachée à une cave principale (parent_id),
        # posée en haut, en bas, à gauche ou à droite (position) d'un casier de référence (ref_id)
        colonnes_caves = {r[1] for r in self.conn.execute("PRAGMA table_info(caves)")}
        for nom, definition in (("parent_id", "INTEGER REFERENCES caves(id) ON DELETE CASCADE"),
                                ("position", "TEXT NOT NULL DEFAULT ''"), ("ref_id", "INTEGER"),
                                ("nom_casier", "TEXT NOT NULL DEFAULT ''"),  # nom du casier principal (1.7.1)
                                ("refrigere", "INTEGER NOT NULL DEFAULT 0"),  # cave électrique (1.8.1)
                                ("disposition", "TEXT"),  # profondeurs et empilement des bouteilles (1.13)
                                # filtre à charbon d'une cave électrique (1.15) : durée de vie, dernier remplacement,
                                # échéance pour laquelle on a déjà prévenu
                                ("filtre_mois", "INTEGER NOT NULL DEFAULT 0"), ("filtre_date", "TEXT NOT NULL DEFAULT ''"),
                                ("filtre_rappel", "TEXT NOT NULL DEFAULT ''"),
                                # couleurs de vin prévues pour ce casier, séparées par des virgules ; vide = toutes (1.30)
                                ("couleurs", "TEXT NOT NULL DEFAULT ''"),
                                ("capteur_temperature", "TEXT NOT NULL DEFAULT ''"),
                                ("capteur_humidite", "TEXT NOT NULL DEFAULT ''")):
            if nom not in colonnes_caves:
                self.conn.execute(f"ALTER TABLE caves ADD COLUMN {nom} {definition}")
        # 1.7.1 : le nom d'une étagère devient facultatif ; on efface les noms donnés automatiquement (« Étagère 2 »)
        if self.conn.execute("PRAGMA user_version").fetchone()[0] < 2:
            self.conn.execute("UPDATE caves SET nom = '' WHERE parent_id IS NOT NULL AND nom GLOB 'Étagère [0-9]*'")
            self.conn.execute("PRAGMA user_version = 2")
        # 1.8.1 : les casiers principaux déjà nommés « … électrique » sont des caves électriques
        if self.conn.execute("PRAGMA user_version").fetchone()[0] < 3:
            self.conn.execute("UPDATE caves SET refrigere = 1 WHERE parent_id IS NULL AND "
                              "(LOWER(nom_casier) LIKE '%lectrique%' OR LOWER(nom) LIKE '%lectrique%')")
            self.conn.execute("PRAGMA user_version = 3")

    def _migrer_type_boisson(self):
        """Élargit l'ancien CHECK sans cascades ni renumérotation des vins."""
        conn = self.conn
        sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'vins' AND type = 'table'").fetchone()[0]
        nouveau_sql, changements = ANCIEN_CHECK_BOISSON.subn(TYPES_BOISSON, sql)
        if not changements:
            return
        conn.execute("PRAGMA foreign_keys = OFF")  # doit précéder BEGIN ; le DROP ne doit pas cascader
        try:
            with conn:
                conn.execute("BEGIN IMMEDIATE")
                objets = conn.execute("SELECT sql FROM sqlite_master WHERE tbl_name = 'vins' "
                                      "AND type IN ('index', 'trigger') AND sql IS NOT NULL").fetchall()
                sequence = conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'vins'").fetchone()
                conn.execute("CREATE TABLE vins_nouveau " + nouveau_sql[nouveau_sql.index("("):])
                conn.execute("INSERT INTO vins_nouveau SELECT * FROM vins")
                conn.execute("DROP TABLE vins")
                conn.execute("ALTER TABLE vins_nouveau RENAME TO vins")
                if sequence:
                    conn.execute("DELETE FROM sqlite_sequence WHERE name = 'vins'")
                    conn.execute("INSERT INTO sqlite_sequence (name, seq) VALUES ('vins', ?)", (sequence[0],))
                for objet in objets:
                    conn.execute(objet[0])
        finally:
            conn.execute("PRAGMA foreign_keys = ON")

    def all(self, sql, params=()):
        with self.lock:
            return [dict(r) for r in self.conn.execute(sql, params).fetchall()]

    def one(self, sql, params=()):
        with self.lock:
            row = self.conn.execute(sql, params).fetchone()
            return dict(row) if row else None

    def scalar(self, sql, params=()):
        with self.lock:
            row = self.conn.execute(sql, params).fetchone()
            return row[0] if row else None

    def transaction(self):
        return _Transaction(self)

    def close(self):
        with self.lock:
            self.conn.close()


class _Transaction:
    def __init__(self, db):
        self.db = db

    def __enter__(self):
        self.db.lock.acquire()
        return self.db.conn

    def __exit__(self, exc_type, exc, tb):
        try:
            if exc_type is None:
                self.db.conn.commit()
            else:
                self.db.conn.rollback()
        finally:
            self.db.lock.release()
        return False
