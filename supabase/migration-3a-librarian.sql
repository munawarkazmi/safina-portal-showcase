-- Migration 3a: add the librarian role.
-- Run this ALONE first (it must commit before 3b can use the new value).
alter type user_role add value if not exists 'librarian';
