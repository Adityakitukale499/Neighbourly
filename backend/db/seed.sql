-- Fictional demo data. Every account uses the password "demo1234".
-- Ids are fixed so tests and docs can refer to them.

INSERT INTO societies (id, name) VALUES
  ('00000000-0000-0000-0000-000000000001', 'Palm Grove'),
  ('00000000-0000-0000-0000-000000000002', 'Lakeview Residency');

INSERT INTO users (id, name, email, password_hash, role, society_id) VALUES
  ('00000000-0000-0000-0000-000000000011', 'Priya Nair',   'priya@example.test', crypt('demo1234', gen_salt('bf', 10)), 'CUSTOMER',   '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000012', 'Arjun Kapoor', 'arjun@example.test', crypt('demo1234', gen_salt('bf', 10)), 'CUSTOMER',   '00000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000021', 'Meera Shah',   'meera@example.test', crypt('demo1234', gen_salt('bf', 10)), 'SHOPKEEPER', NULL),
  ('00000000-0000-0000-0000-000000000022', 'Rohan Mehta',  'rohan@example.test', crypt('demo1234', gen_salt('bf', 10)), 'SHOPKEEPER', NULL),
  ('00000000-0000-0000-0000-000000000023', 'Zara Khan',    'zara@example.test',  crypt('demo1234', gen_salt('bf', 10)), 'SHOPKEEPER', NULL);

-- Priya has saved delivery details; Arjun has none yet, so his first checkout asks for them.
UPDATE users
   SET flat_number = 'A-402', block = 'Tower A', phone = '9000000001'
 WHERE id = '00000000-0000-0000-0000-000000000011';

INSERT INTO shops (id, name, category) VALUES
  ('10000000-0000-0000-0000-000000000001', 'Fresh Basket',    'Groceries'),
  ('10000000-0000-0000-0000-000000000002', 'Daily Pantry',    'Essentials'),
  ('10000000-0000-0000-0000-000000000003', 'The Corner Deli', 'Deli');

-- Fresh Basket serves both societies; the other two serve one each.
INSERT INTO shop_societies (shop_id, society_id) VALUES
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002');

INSERT INTO shopkeepers (user_id, shop_id) VALUES
  ('00000000-0000-0000-0000-000000000021', '10000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000022', '10000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000023', '10000000-0000-0000-0000-000000000003');

-- Stock makes the demo interesting: Cherry Tomatoes are nearly gone, Robusta Bananas are listed
-- but sold out, and Seasonal Strawberries are hidden by the shopkeeper.
INSERT INTO products (id, shop_id, name, unit, price_paise, emoji, stock_quantity, active) VALUES
  -- Fresh Basket
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'A2 Farm Milk',          '1 L',       7400,  '🥛', 40, TRUE),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Baby Spinach',          '250 g',     4200,  '🥬', 25, TRUE),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'Cherry Tomatoes',       '250 g',     6500,  '🍅', 3,  TRUE),
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', 'Robusta Bananas',       'Pack of 6', 4800,  '🍌', 0,  TRUE),
  ('20000000-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000001', 'Seasonal Strawberries', '200 g',     12000, '🍓', 12, FALSE),
  -- Daily Pantry
  ('20000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002', 'Sourdough Loaf',        '400 g',     9500,  '🍞', 20, TRUE),
  ('20000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000002', 'Free Range Eggs',       'Pack of 6', 10800, '🥚', 30, TRUE),
  ('20000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000002', 'Basmati Rice',          '1 kg',      16500, '🍚', 35, TRUE),
  ('20000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000002', 'Salted Butter',         '100 g',     6200,  '🧈', 24, TRUE),
  -- The Corner Deli
  ('20000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000003', 'Morning Blend',         '250 g',     28000, '☕', 20, TRUE),
  ('20000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000003', 'Butter Croissants',     'Pack of 2', 14000, '🥐', 22, TRUE),
  ('20000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000003', 'Aged Cheddar',          '200 g',     32000, '🧀', 28, TRUE),
  ('20000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000003', 'Dark Chocolate',        '80 g',      18000, '🍫', 36, TRUE);
