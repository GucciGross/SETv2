-- Two consecutive scheduled ratings can change the next prompt without
-- retaining any earlier ratings, learner answers or unscheduled attempts.
ALTER TABLE path_progress ADD COLUMN practice_repeated boolean NOT NULL DEFAULT false;
