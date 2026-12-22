import {randomBytes,randomUUID,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import {z} from 'zod';
import {db} from './db.js';
export const cities=['Bengaluru','Mumbai','Delhi','Hyderabad','Chennai','Pune'];
export const centers={Bengaluru:[12.9716,77.5946],Mumbai:[19.076,72.8777],Delhi:[28.6139,77.209],Hyderabad:[17.385,78.4867],Chennai:[13.0827,80.2707],Pune:[18.5204,73.8567]};
export const profileSchema=z.object({diet:z.enum(['veg','jain','eggetarian','nonveg']).default('veg'),allergens:z.array(z.string().min(1).max(50)).max(30).default([]),city:z.enum(cities).default('Bengaluru'),budget:z.number().positive().max(100000).default(500),address:z.object({label:z.string().min(3).max(300),lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180)}).optional()});
export function fail(code,message,status=400){const e=new Error(message);e.code=code;e.status=status;throw e;}
export const digest=t=>createHash('sha256').update(t).digest('hex');
export function issueToken(id){const token=randomBytes(32).toString('base64url');db.prepare('INSERT INTO tokens VALUES(?,?,?)').run(digest(token),id,Date.now()+7*86400000);return token;}
export function createUser(profile,email=null,password=null){const p=profileSchema.parse(profile);const id=randomUUID();let hash=null;if(password){const salt=randomBytes(16).toString('hex');hash=salt+':'+scryptSync(password,salt,64).toString('hex');}db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(id,email,hash,JSON.stringify(p));return {token:issueToken(id),user:{id,email,profile:p}};}
export function login(email,password){const u=db.prepare('SELECT * FROM users WHERE email=?').get(email);if(!u?.password)fail('INVALID_LOGIN','Incorrect email or password',401);const [salt,hash]=u.password.split(':');if(!timingSafeEqual(Buffer.from(hash,'hex'),scryptSync(password,salt,64)))fail('INVALID_LOGIN','Incorrect email or password',401);return {token:issueToken(u.id),user:{id:u.id,email:u.email,profile:JSON.parse(u.profile)}};}
export function authenticate(token){const u=db.prepare('SELECT users.* FROM tokens JOIN users ON users.id=tokens.user_id WHERE token=? AND expires>?').get(digest(token||''),Date.now());if(!u)fail('UNAUTHORIZED','A valid bearer token is required',401);return {id:u.id,email:u.email,profile:JSON.parse(u.profile)};}
export function auth(req,res,next){try{req.token=req.headers.authorization?.replace(/^Bearer\s+/i,'');req.user=authenticate(req.token);next();}catch(e){next(e);}}
