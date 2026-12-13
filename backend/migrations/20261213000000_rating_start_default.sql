-- +goose Up
ALTER TABLE player_ratings ALTER COLUMN rating SET DEFAULT 150;

-- +goose Down
ALTER TABLE player_ratings ALTER COLUMN rating SET DEFAULT 1200;
