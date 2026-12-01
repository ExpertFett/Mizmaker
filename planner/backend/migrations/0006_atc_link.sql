-- ATC voice link: the group's ATC listener (DCS-ATC) dials out to DCS:OPT with
-- a pairing key, and the ATC tab switches the AI controllers on and off.
--
-- Run in the Supabase SQL Editor after 0005_profile_kind.sql. Only the SHA-256
-- of the key's secret is stored; the key itself is shown once, when an admin
-- generates it. Until this runs, "Generate pairing key" reports that it could
-- not save the key, and nothing else changes.

alter table server_profiles
    add column if not exists atc_key_hash text;
