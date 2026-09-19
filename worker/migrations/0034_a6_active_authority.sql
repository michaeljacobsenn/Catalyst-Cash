CREATE TABLE IF NOT EXISTS a6_active_authorities (
  authority_id TEXT PRIMARY KEY,
  authority_epoch INTEGER NOT NULL CHECK (authority_epoch > 0),
  valid_until TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0, 1))
);

CREATE TRIGGER IF NOT EXISTS a6_active_authority_on_issuance
AFTER INSERT ON a6_authority_issuances
BEGIN
  INSERT OR REPLACE INTO a6_active_authorities (authority_id, authority_epoch, valid_until, active)
  VALUES (NEW.authority_id, NEW.authority_epoch, json_extract(NEW.signed_authority_json, '$.validUntil'), 1);
END;

CREATE TRIGGER IF NOT EXISTS a6_active_authority_on_revoke
AFTER INSERT ON a6_authority_controls
WHEN NEW.action = 'REVOKE'
BEGIN
  UPDATE a6_active_authorities SET active = 0
  WHERE authority_id = NEW.authority_id AND authority_epoch = NEW.authority_epoch;
END;

CREATE TRIGGER IF NOT EXISTS a6_active_authority_on_supersede
AFTER INSERT ON a6_authority_controls
WHEN NEW.action = 'SUPERSEDE'
BEGIN
  UPDATE a6_active_authorities SET active = 0
  WHERE authority_id = NEW.authority_id AND authority_epoch = NEW.authority_epoch;
  INSERT OR REPLACE INTO a6_active_authorities (authority_id, authority_epoch, valid_until, active)
  VALUES (NEW.successor_authority_id, NEW.successor_authority_epoch,
    json_extract(NEW.signed_successor_authority_json, '$.validUntil'), 1);
END;

INSERT OR IGNORE INTO a6_active_authorities (authority_id, authority_epoch, valid_until, active)
SELECT authority_id, authority_epoch, json_extract(signed_authority_json, '$.validUntil'), 1
FROM a6_authority_issuances
WHERE json_valid(signed_authority_json)
  AND json_extract(signed_authority_json, '$.authorityId') = authority_id
  AND json_extract(signed_authority_json, '$.authorityEpoch') = authority_epoch
  AND json_extract(signed_authority_json, '$.validUntil') IS NOT NULL;

-- A pre-migration successor exists only in its persisted SUPERSEDE control. Rebuild
-- only complete, linked chains; any omitted persisted control disables that lifecycle.
INSERT OR REPLACE INTO a6_active_authorities (authority_id, authority_epoch, valid_until, active)
WITH RECURSIVE valid_controls AS (
  SELECT c.lifecycle_id, c.sequence, c.unsigned_control_hash, c.action, c.authority_id,
         c.authority_epoch, c.unsigned_authority_hash, c.successor_authority_id,
         c.successor_authority_epoch, c.successor_unsigned_authority_hash, c.signed_successor_authority_json
  FROM a6_authority_controls c JOIN a6_authority_issuances i
    ON i.lifecycle_id = c.lifecycle_id AND i.authority_epoch = 1
   AND i.authority_id = c.authority_id AND i.unsigned_authority_hash = c.unsigned_authority_hash
  WHERE json_valid(i.signed_authority_json)
    AND json_extract(i.signed_authority_json, '$.authorityId') = i.authority_id
    AND json_extract(i.signed_authority_json, '$.authorityEpoch') = i.authority_epoch
    AND json_extract(i.signed_authority_json, '$.validUntil') IS NOT NULL
    AND c.sequence = 1 AND c.previous_control_hash IS NULL AND json_valid(c.signed_control_json)
    AND (c.action = 'REVOKE' OR (c.action = 'SUPERSEDE'
      AND c.successor_authority_epoch = c.authority_epoch + 1
      AND length(c.successor_unsigned_authority_hash) = 64
      AND json_valid(c.signed_successor_authority_json)
      AND json_extract(c.signed_successor_authority_json, '$.authorityId') = c.successor_authority_id
      AND json_extract(c.signed_successor_authority_json, '$.authorityEpoch') = c.successor_authority_epoch
      AND json_extract(c.signed_successor_authority_json, '$.validUntil') IS NOT NULL))
  UNION ALL
  SELECT c.lifecycle_id, c.sequence, c.unsigned_control_hash, c.action, c.authority_id,
         c.authority_epoch, c.unsigned_authority_hash, c.successor_authority_id,
         c.successor_authority_epoch, c.successor_unsigned_authority_hash, c.signed_successor_authority_json
  FROM a6_authority_controls c JOIN valid_controls p
    ON p.lifecycle_id = c.lifecycle_id AND p.sequence + 1 = c.sequence
   AND p.action = 'SUPERSEDE' AND p.unsigned_control_hash = c.previous_control_hash
   AND p.successor_authority_id = c.authority_id AND p.successor_authority_epoch = c.authority_epoch
   AND p.successor_unsigned_authority_hash = c.unsigned_authority_hash
  WHERE json_valid(c.signed_control_json)
    AND (c.action = 'REVOKE' OR (c.action = 'SUPERSEDE'
      AND c.successor_authority_epoch = c.authority_epoch + 1
      AND length(c.successor_unsigned_authority_hash) = 64
      AND json_valid(c.signed_successor_authority_json)
      AND json_extract(c.signed_successor_authority_json, '$.authorityId') = c.successor_authority_id
      AND json_extract(c.signed_successor_authority_json, '$.authorityEpoch') = c.successor_authority_epoch
      AND json_extract(c.signed_successor_authority_json, '$.validUntil') IS NOT NULL))
), valid_lifecycles AS (
  SELECT lifecycle_id FROM valid_controls GROUP BY lifecycle_id
  HAVING COUNT(*) = (SELECT COUNT(*) FROM a6_authority_controls c WHERE c.lifecycle_id = valid_controls.lifecycle_id)
)
SELECT successor_authority_id, successor_authority_epoch,
       json_extract(signed_successor_authority_json, '$.validUntil'), 1
FROM valid_controls WHERE action = 'SUPERSEDE'
  AND lifecycle_id IN (SELECT lifecycle_id FROM valid_lifecycles);

WITH RECURSIVE valid_controls AS (
  SELECT c.lifecycle_id, c.sequence, c.unsigned_control_hash, c.action, c.authority_id,
         c.authority_epoch, c.unsigned_authority_hash, c.successor_authority_id,
         c.successor_authority_epoch, c.successor_unsigned_authority_hash
  FROM a6_authority_controls c JOIN a6_authority_issuances i
    ON i.lifecycle_id = c.lifecycle_id AND i.authority_epoch = 1
   AND i.authority_id = c.authority_id AND i.unsigned_authority_hash = c.unsigned_authority_hash
  WHERE json_valid(i.signed_authority_json)
    AND json_extract(i.signed_authority_json, '$.authorityId') = i.authority_id
    AND json_extract(i.signed_authority_json, '$.authorityEpoch') = i.authority_epoch
    AND json_extract(i.signed_authority_json, '$.validUntil') IS NOT NULL
    AND c.sequence = 1 AND c.previous_control_hash IS NULL AND json_valid(c.signed_control_json)
    AND (c.action = 'REVOKE' OR (c.action = 'SUPERSEDE' AND c.successor_authority_epoch = c.authority_epoch + 1
      AND length(c.successor_unsigned_authority_hash) = 64 AND json_valid(c.signed_successor_authority_json)
      AND json_extract(c.signed_successor_authority_json, '$.authorityId') = c.successor_authority_id
      AND json_extract(c.signed_successor_authority_json, '$.authorityEpoch') = c.successor_authority_epoch
      AND json_extract(c.signed_successor_authority_json, '$.validUntil') IS NOT NULL))
  UNION ALL
  SELECT c.lifecycle_id, c.sequence, c.unsigned_control_hash, c.action, c.authority_id,
         c.authority_epoch, c.unsigned_authority_hash, c.successor_authority_id,
         c.successor_authority_epoch, c.successor_unsigned_authority_hash
  FROM a6_authority_controls c JOIN valid_controls p
    ON p.lifecycle_id = c.lifecycle_id AND p.sequence + 1 = c.sequence AND p.action = 'SUPERSEDE'
   AND p.unsigned_control_hash = c.previous_control_hash AND p.successor_authority_id = c.authority_id
   AND p.successor_authority_epoch = c.authority_epoch AND p.successor_unsigned_authority_hash = c.unsigned_authority_hash
  WHERE json_valid(c.signed_control_json)
    AND (c.action = 'REVOKE' OR (c.action = 'SUPERSEDE' AND c.successor_authority_epoch = c.authority_epoch + 1
      AND length(c.successor_unsigned_authority_hash) = 64 AND json_valid(c.signed_successor_authority_json)
      AND json_extract(c.signed_successor_authority_json, '$.authorityId') = c.successor_authority_id
      AND json_extract(c.signed_successor_authority_json, '$.authorityEpoch') = c.successor_authority_epoch
      AND json_extract(c.signed_successor_authority_json, '$.validUntil') IS NOT NULL))
), valid_lifecycles AS (
  SELECT lifecycle_id FROM valid_controls GROUP BY lifecycle_id
  HAVING COUNT(*) = (SELECT COUNT(*) FROM a6_authority_controls c WHERE c.lifecycle_id = valid_controls.lifecycle_id)
), invalid_lifecycles AS (
  SELECT DISTINCT lifecycle_id FROM a6_authority_controls
  EXCEPT SELECT lifecycle_id FROM valid_lifecycles
)
UPDATE a6_active_authorities SET active = 0
WHERE EXISTS (
  SELECT 1 FROM a6_authority_controls c
  WHERE c.lifecycle_id IN (SELECT lifecycle_id FROM invalid_lifecycles)
    AND (c.authority_id = a6_active_authorities.authority_id OR c.successor_authority_id = a6_active_authorities.authority_id)
) OR EXISTS (
  SELECT 1 FROM a6_authority_issuances i
  WHERE i.lifecycle_id IN (SELECT lifecycle_id FROM invalid_lifecycles)
    AND i.authority_id = a6_active_authorities.authority_id
) OR EXISTS (
  SELECT 1 FROM valid_controls c
  WHERE c.lifecycle_id IN (SELECT lifecycle_id FROM valid_lifecycles)
    AND c.authority_id = a6_active_authorities.authority_id AND c.authority_epoch = a6_active_authorities.authority_epoch
);
