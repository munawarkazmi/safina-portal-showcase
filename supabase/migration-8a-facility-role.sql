-- Migration 8a: add the facility staff role (gym / daycare staff).
-- Run this ALONE first (it must commit before 8b can use the new value).
alter type user_role add value if not exists 'facility_staff';
