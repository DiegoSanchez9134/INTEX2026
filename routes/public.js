const express = require('express');
const router = express.Router();

router.get('/', (req, res) => res.render('public/home', { title: 'Home' }));
router.get('/about', (req, res) => res.render('public/about', { title: 'About' }));
router.get('/get-involved', (req, res) => res.render('public/get-involved', { title: 'Get Involved' }));
router.get('/privacy', (req, res) => res.render('public/privacy', { title: 'Privacy' }));
router.get('/login', (req, res) => res.render('auth/login', { title: 'Sign in' }));
router.get('/signup', (req, res) => res.render('auth/signup', { title: 'Create account' }));
module.exports = router;
