const express = require("express");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cookieParser = require("cookie-parser");
const multer = require("multer");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, "zevrn.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'customer',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,slug TEXT UNIQUE NOT NULL,category TEXT NOT NULL,description TEXT NOT NULL,price REAL NOT NULL,compare_price REAL DEFAULT 0,image TEXT NOT NULL,images TEXT DEFAULT '[]',sizes TEXT DEFAULT '["S","M","L","XL"]',stock INTEGER DEFAULT 10,featured INTEGER DEFAULT 0,active INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY AUTOINCREMENT,order_number TEXT UNIQUE NOT NULL,user_id INTEGER,customer_name TEXT NOT NULL,email TEXT NOT NULL,phone TEXT NOT NULL,address TEXT NOT NULL,city TEXT NOT NULL,state TEXT NOT NULL,pincode TEXT NOT NULL,notes TEXT DEFAULT '',items TEXT NOT NULL,subtotal REAL NOT NULL,total REAL NOT NULL,payment_method TEXT DEFAULT 'COD',status TEXT DEFAULT 'Pending',created_at TEXT DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(user_id) REFERENCES users(id));
`);
const q = (sql) => db.prepare(sql);
const seed = [
 ["Afterdark Oversized Tee","afterdark-oversized-tee","T-Shirts","Heavyweight oversized cotton tee with a clean back print.",899,1199,"https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=900",["S","M","L","XL"],24,1],
 ["Shadow Utility Hoodie","shadow-utility-hoodie","Hoodies","Relaxed fit fleece hoodie built for everyday layering.",1799,2199,"https://images.unsplash.com/photo-1556821840-3a63f95609a7?w=900",["S","M","L","XL"],14,1],
 ["Void Cargo Pants","void-cargo-pants","Bottomwear","Tapered utility cargos with functional pocket detailing.",1599,1899,"https://images.unsplash.com/photo-1473966968600-fa801b869a1a?w=900",["S","M","L","XL"],12,0],
 ["Signal Graphic Tee","signal-graphic-tee","T-Shirts","Statement graphic tee with a soft premium hand-feel.",999,1299,"https://images.unsplash.com/photo-1523381210434-271e8be1f52b?w=900",["S","M","L","XL"],20,0],
 ["Core Zip Jacket","core-zip-jacket","Outerwear","Minimal zip layer with a structured streetwear silhouette.",2299,2699,"https://images.unsplash.com/photo-1551028719-00167b16eac5?w=900",["S","M","L","XL"],8,1],
 ["Nightshift Cap","nightshift-cap","Accessories","Everyday six-panel cap with adjustable closure.",599,799,"https://images.unsplash.com/photo-1588850561407-ed78c282e89b?w=900",["One Size"],30,0]
];
if (q("SELECT COUNT(*) c FROM products").get().c === 0) {
  const ins = q("INSERT INTO products(name,slug,category,description,price,compare_price,image,sizes,stock,featured) VALUES(?,?,?,?,?,?,?,?,?,?)");
  seed.forEach((p,i) => {
    // Replace intentionally generic image URLs with valid curated fallbacks where needed.
    const image = p[6].includes("151 pants") ? "https://images.unsplash.com/photo-1473966968600-fa801b869a1a?w=900" : p[6].includes("1500000000000") ? "https://images.unsplash.com/photo-1523381210434-271e8be1f52b?w=900" : p[6];
    ins.run(p[0],p[1],p[2],p[3],p[4],p[5],image,JSON.stringify(p[7]),p[8],p[9]);
  });
}
const adminEmail = (process.env.ADMIN_EMAIL || "admin@zevrn.in").toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD;
if (process.env.NODE_ENV === "production" && (!adminPassword || adminPassword.length < 12)) {
  throw new Error("Set ADMIN_PASSWORD to a unique password of at least 12 characters in your Render environment variables.");
}
const effectiveAdminPassword = adminPassword || "ChangeThisStrongPassword123!";
if (!q("SELECT id FROM users WHERE email=?").get(adminEmail)) {
  q("INSERT INTO users(name,email,password,role) VALUES(?,?,?,'admin')").run("ZEVRN Admin",adminEmail,bcrypt.hashSync(effectiveAdminPassword,12));
}
app.use(express.json({limit:"1mb"}));
app.use(cookieParser());
app.use(express.static(path.join(__dirname,"public")));
app.use("/uploads", express.static(UPLOAD_DIR));
const secret = process.env.JWT_SECRET || "dev-only-change-this-secret-before-deploy";
function tokenFor(user){ return jwt.sign({id:user.id,email:user.email,role:user.role,name:user.name},secret,{expiresIn:"7d"}); }
function auth(req,res,next){
  try { const t=req.cookies.zevrn_token || (req.headers.authorization||"").replace(/^Bearer /,""); if(!t) return res.status(401).json({error:"Please sign in."}); req.user=jwt.verify(t,secret); next(); }
  catch { return res.status(401).json({error:"Session expired. Please sign in again."}); }
}
function admin(req,res,next){ if(req.user?.role!=="admin") return res.status(403).json({error:"Admin access required."}); next(); }
function safeUser(u){ return {id:u.id,name:u.name,email:u.email,role:u.role}; }
function slugify(s){ return s.toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/(^-|-$)/g,""); }
const upload = multer({storage:multer.diskStorage({destination:UPLOAD_DIR,filename:(req,file,cb)=>cb(null,Date.now()+"-"+file.originalname.replace(/[^a-zA-Z0-9._-]/g,""))}),limits:{fileSize:5*1024*1024},fileFilter:(req,file,cb)=>cb(null,/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype))});
app.get("/api/health",(req,res)=>res.json({ok:true,store:"ZEVRN"}));
app.get("/api/products",(req,res)=>{
 const {category,search,featured,sort}=req.query; let sql="SELECT * FROM products WHERE active=1",args=[];
 if(category && category!=="All"){sql+=" AND category=?";args.push(category);}
 if(search){sql+=" AND (name LIKE ? OR description LIKE ?)";args.push("%"+search+"%","%"+search+"%");}
 if(featured==="1") sql+=" AND featured=1";
 sql+= sort==="price-low"?" ORDER BY price ASC":sort==="price-high"?" ORDER BY price DESC":" ORDER BY featured DESC,id DESC";
 res.json(q(sql).all(...args).map(p=>({...p,sizes:JSON.parse(p.sizes),images:JSON.parse(p.images)})));
});
app.get("/api/products/:slug",(req,res)=>{const p=q("SELECT * FROM products WHERE slug=? AND active=1").get(req.params.slug); if(!p)return res.status(404).json({error:"Product not found"});res.json({...p,sizes:JSON.parse(p.sizes),images:JSON.parse(p.images)});});
app.post("/api/auth/register",(req,res)=>{
 const {name,email,password}=req.body||{}; if(!name||!email||!password||password.length<8)return res.status(400).json({error:"Enter your name, a valid email and a password of at least 8 characters."});
 const e=String(email).trim().toLowerCase(); if(q("SELECT id FROM users WHERE email=?").get(e))return res.status(409).json({error:"An account with this email already exists."});
 const r=q("INSERT INTO users(name,email,password,role) VALUES(?,?,?,'customer')").run(String(name).trim(),e,bcrypt.hashSync(password,12)); const u=q("SELECT * FROM users WHERE id=?").get(r.lastInsertRowid);
 res.cookie("zevrn_token",tokenFor(u),{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:7*864e5});res.json({user:safeUser(u)});
});
app.post("/api/auth/login",(req,res)=>{
 const {email,password}=req.body||{};const u=q("SELECT * FROM users WHERE email=?").get(String(email||"").trim().toLowerCase());
 if(!u||!bcrypt.compareSync(password||"",u.password))return res.status(401).json({error:"Incorrect email or password."});
 res.cookie("zevrn_token",tokenFor(u),{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:7*864e5});res.json({user:safeUser(u)});
});
app.post("/api/auth/logout",(req,res)=>res.clearCookie("zevrn_token").json({ok:true}));
app.get("/api/auth/me",auth,(req,res)=>{const u=q("SELECT * FROM users WHERE id=?").get(req.user.id);if(!u)return res.status(401).json({error:"Account not found"});res.json({user:safeUser(u)});});
app.post("/api/orders",auth,(req,res)=>{
 const {items,customer}=req.body||{}; if(!Array.isArray(items)||!items.length||!customer)return res.status(400).json({error:"Your cart is empty or delivery details are missing."});
 const required=["name","email","phone","address","city","state","pincode"]; if(required.some(k=>!String(customer[k]||"").trim()))return res.status(400).json({error:"Please complete all required delivery details."});
 const tx=db.transaction(()=>{
  let subtotal=0,finalItems=[];
  for(const item of items){
   const p=q("SELECT * FROM products WHERE id=? AND active=1").get(Number(item.productId));
   const qty=Math.max(1,Math.min(10,Number(item.quantity)||1));
   if(!p||p.stock<qty)throw new Error("One or more items are unavailable or out of stock.");
   if(!JSON.parse(p.sizes).includes(item.size))throw new Error("Please select a valid size for "+p.name+".");
   subtotal+=p.price*qty; finalItems.push({productId:p.id,name:p.name,slug:p.slug,image:p.image,price:p.price,quantity:qty,size:item.size});
  }
  const number="ZV"+Date.now().toString().slice(-8)+Math.floor(Math.random()*90+10);
  const r=q("INSERT INTO orders(order_number,user_id,customer_name,email,phone,address,city,state,pincode,notes,items,subtotal,total,payment_method) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'COD')").run(number,req.user.id,String(customer.name),String(customer.email),String(customer.phone),String(customer.address),String(customer.city),String(customer.state),String(customer.pincode),String(customer.notes||""),JSON.stringify(finalItems),subtotal,subtotal);
  finalItems.forEach(i=>q("UPDATE products SET stock=stock-? WHERE id=?").run(i.quantity,i.productId));
  return {id:r.lastInsertRowid,orderNumber:number,total:subtotal,items:finalItems};
 });
 try{res.status(201).json(tx());}catch(e){res.status(400).json({error:e.message});}
});
app.get("/api/orders/mine",auth,(req,res)=>res.json(q("SELECT id,order_number,customer_name,total,status,items,created_at FROM orders WHERE user_id=? ORDER BY id DESC").all(req.user.id).map(o=>({...o,items:JSON.parse(o.items)}))));
app.get("/api/orders/:number",auth,(req,res)=>{const o=q("SELECT * FROM orders WHERE order_number=? AND user_id=?").get(req.params.number,req.user.id);if(!o)return res.status(404).json({error:"Order not found"});res.json({...o,items:JSON.parse(o.items)});});
app.get("/api/admin/stats",auth,admin,(req,res)=>res.json({
 products:q("SELECT COUNT(*) c FROM products").get().c,orders:q("SELECT COUNT(*) c FROM orders").get().c,customers:q("SELECT COUNT(*) c FROM users WHERE role='customer'").get().c,revenue:q("SELECT COALESCE(SUM(total),0) n FROM orders WHERE status!='Cancelled'").get().n,pending:q("SELECT COUNT(*) c FROM orders WHERE status='Pending'").get().c
}));
app.get("/api/admin/products",auth,admin,(req,res)=>res.json(q("SELECT * FROM products ORDER BY id DESC").all().map(p=>({...p,sizes:JSON.parse(p.sizes),images:JSON.parse(p.images)}))));
app.post("/api/admin/upload",auth,admin,upload.single("image"),(req,res)=>{if(!req.file)return res.status(400).json({error:"Choose a JPG, PNG, WEBP or GIF image under 5 MB."});res.json({url:"/uploads/"+req.file.filename});});
app.post("/api/admin/products",auth,admin,(req,res)=>{
 const p=req.body||{};if(!p.name||!p.category||!p.description||!Number.isFinite(Number(p.price))||Number(p.price)<0)return res.status(400).json({error:"Name, category, description and a valid price are required."});
 let slug=slugify(p.slug||p.name);if(q("SELECT id FROM products WHERE slug=?").get(slug))slug+="-"+Date.now().toString().slice(-5);
 const r=q("INSERT INTO products(name,slug,category,description,price,compare_price,image,sizes,stock,featured,active) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(p.name,slug,p.category,p.description,Number(p.price),Number(p.compare_price)||0,p.image||"https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=900",JSON.stringify(Array.isArray(p.sizes)?p.sizes:["S","M","L","XL"]),Math.max(0,Number(p.stock)||0),p.featured?1:0,p.active===false?0:1);
 res.status(201).json({id:r.lastInsertRowid,slug});
});
app.put("/api/admin/products/:id",auth,admin,(req,res)=>{
 const p=req.body||{};const old=q("SELECT * FROM products WHERE id=?").get(req.params.id);if(!old)return res.status(404).json({error:"Product not found"});
 q("UPDATE products SET name=?,category=?,description=?,price=?,compare_price=?,image=?,sizes=?,stock=?,featured=?,active=? WHERE id=?").run(p.name||old.name,p.category||old.category,p.description||old.description,Number(p.price??old.price),Number(p.compare_price??old.compare_price),p.image||old.image,JSON.stringify(Array.isArray(p.sizes)?p.sizes:JSON.parse(old.sizes)),Math.max(0,Number(p.stock??old.stock)),p.featured===undefined?old.featured:(p.featured?1:0),p.active===undefined?old.active:(p.active?1:0),old.id);res.json({ok:true});
});
app.delete("/api/admin/products/:id",auth,admin,(req,res)=>{q("UPDATE products SET active=0 WHERE id=?").run(req.params.id);res.json({ok:true});});
app.get("/api/admin/orders",auth,admin,(req,res)=>res.json(q("SELECT * FROM orders ORDER BY id DESC").all().map(o=>({...o,items:JSON.parse(o.items)}))));
app.patch("/api/admin/orders/:id",auth,admin,(req,res)=>{const allowed=["Pending","Confirmed","Processing","Shipped","Delivered","Cancelled"];if(!allowed.includes(req.body.status))return res.status(400).json({error:"Invalid order status"});const o=q("SELECT * FROM orders WHERE id=?").get(req.params.id);if(!o)return res.status(404).json({error:"Order not found"});if(o.status!=="Cancelled"&&req.body.status==="Cancelled"){JSON.parse(o.items).forEach(i=>q("UPDATE products SET stock=stock+? WHERE id=?").run(i.quantity,i.productId));}q("UPDATE orders SET status=? WHERE id=?").run(req.body.status,o.id);res.json({ok:true});});
app.get("/api/admin/customers",auth,admin,(req,res)=>res.json(q("SELECT u.id,u.name,u.email,u.created_at,COUNT(o.id) orders,COALESCE(SUM(o.total),0) spent FROM users u LEFT JOIN orders o ON o.user_id=u.id WHERE u.role='customer' GROUP BY u.id ORDER BY u.id DESC").all()));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`ZEVRN running on ${PORT}`));
