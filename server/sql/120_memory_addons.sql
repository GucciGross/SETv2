-- Plug-ins and browser extensions each get an independent, revocable link.
ALTER TABLE memory_links DROP CONSTRAINT memory_links_mode_check;
ALTER TABLE memory_links ADD CONSTRAINT memory_links_mode_check
  CHECK (mode IN ('legacy','browser','windows','notion','obsidian','extension'));
