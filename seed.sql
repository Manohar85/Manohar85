-- UnionApp Database Seed Data for PostgreSQL
-- Run this after schema.sql to populate demo data

-- Insert demo users
INSERT INTO users (name, email, password, role) VALUES
('Admin User', 'admin@example.com', '$2a$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'ceo'),
('John Customer', 'john@example.com', '$2a$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'customer'),
('Jane Vendor', 'jane@example.com', '$2a$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'vendor'),
('Mike Contractor', 'mike@example.com', '$2a$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'vendor'),
('Sarah Customer', 'sarah@example.com', '$2a$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'customer');

-- Insert demo vendors
INSERT INTO vendors (name, category, lat, lng, city, address, phone, rating, user_id) VALUES
('Tech Solutions Inc', 'Technology', 40.7128, -74.0060, 'New York', '123 Tech St, NY', '+1-555-0101', 4.5, 3),
('Green Gardens', 'Gardening', 34.0522, -118.2437, 'Los Angeles', '456 Garden Ave, LA', '+1-555-0102', 4.2, 4),
('Quick Fix Repairs', 'Home Services', 41.8781, -87.6298, 'Chicago', '789 Repair Blvd, Chicago', '+1-555-0103', 4.8, 4),
('Fresh Foods Market', 'Grocery', 29.7604, -95.3698, 'Houston', '321 Market St, Houston', '+1-555-0104', 4.1, 3),
('Auto Masters', 'Automotive', 33.4484, -112.0740, 'Phoenix', '654 Auto Dr, Phoenix', '+1-555-0105', 4.6, 4);

-- Insert demo posts
INSERT INTO posts (title, description, image, price, category, user_id) VALUES
('Looking for Web Developer', 'Need a React developer for a 3-month project', 'https://picsum.photos/seed/webdev/400/300', 5000.00, 'Technology', 2),
('Garden Maintenance Service', 'Weekly garden maintenance and landscaping', 'https://picsum.photos/seed/garden/400/300', 150.00, 'Gardening', 3),
('House Painting Job', 'Need professional painters for 2000 sq ft house', 'https://picsum.photos/seed/paint/400/300', 3000.00, 'Home Services', 2),
('Car Repair Service', 'Expert mechanic available for all car repairs', 'https://picsum.photos/seed/car/400/300', 75.00, 'Automotive', 4),
('Fresh Produce Delivery', 'Daily fresh fruits and vegetables delivery', 'https://picsum.photos/seed/food/400/300', 25.00, 'Grocery', 5);

-- Insert demo products
INSERT INTO products (name, description, price, category, image, vendor_id, stock_quantity) VALUES
('Web Development Package', 'Complete website development service', 2500.00, 'Technology', 'https://picsum.photos/seed/web/300/200', 1, 5),
('Garden Tools Set', 'Professional gardening tools kit', 299.99, 'Gardening', 'https://picsum.photos/seed/tools/300/200', 2, 10),
('House Paint - White', 'Premium quality interior paint', 45.99, 'Home Services', 'https://picsum.photos/seed/paint/300/200', 3, 50),
('Oil Change Service', 'Complete oil change with filter', 39.99, 'Automotive', 'https://picsum.photos/seed/oil/300/200', 5, 20),
('Organic Apple Basket', 'Fresh organic apples - 5 lbs', 12.99, 'Grocery', 'https://picsum.photos/seed/apples/300/200', 4, 25);

-- Insert demo contracts
INSERT INTO contracts (title, description, price, status, customer_id, vendor_id, product_id) VALUES
('Website Development Contract', '3-month web development project', 5000.00, 'active', 2, 1, 1),
('Garden Maintenance Agreement', 'Monthly garden care service', 450.00, 'active', 5, 2, 2),
('House Painting Project', 'Complete house painting service', 3000.00, 'completed', 2, 3, 3),
('Car Repair Service', 'Engine tune-up and oil change', 150.00, 'pending', 5, 5, 4),
('Weekly Grocery Delivery', 'Fresh produce delivery service', 125.00, 'active', 2, 4, 5);

-- Insert demo comments
INSERT INTO comments (post_id, user_id, content) VALUES
(1, 3, 'I can help with React development. I have 5 years experience.'),
(1, 2, 'Great! Please send me your portfolio.'),
(2, 5, 'Do you provide organic gardening services?'),
(2, 3, 'Yes, we specialize in organic and sustainable gardening.'),
(3, 4, 'I have a team of 3 painters available next month.'),
(4, 5, 'What brands of oil do you use?'),
(4, 4, 'We use premium synthetic oils from top manufacturers.'),
(5, 2, 'How often do you deliver?'),
(5, 5, 'We deliver 3 times a week - Monday, Wednesday, Friday.');

-- Insert demo notifications
INSERT INTO contract_notifications (contract_id, user_id, message, type) VALUES
(1, 2, 'Your website development contract has been activated', 'status_change'),
(2, 5, 'Garden maintenance service scheduled for next week', 'reminder'),
(3, 2, 'House painting project completed successfully', 'status_change'),
(4, 5, 'Car repair appointment confirmed for tomorrow', 'reminder'),
(5, 2, 'Weekly grocery delivery will start Monday', 'update');
