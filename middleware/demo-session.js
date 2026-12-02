const session = require('express-session');
const { randomBytes } = require('node:crypto');

const cookieName = 'srca.demo';
const account = Object.freeze({
  firstName: 'Test',
  lastName: 'Tester',
  email: 'test@test.com',
  role: 'Admin'
});

const localSession = session({
  name: cookieName,
  secret: randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000 }
});

function demoSession(req, res, next) {
  const address = req.socket.remoteAddress;
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
  res.locals.localDemo = req.app.get('env') === 'development' && loopback;
  res.locals.demoUser = null;
  if (!res.locals.localDemo) return next();

  return localSession(req, res, error => {
    if (error) return next(error);
    if (req.session.demoAdmin) res.locals.demoUser = account;
    next();
  });
}

module.exports = { demoSession, account, cookieName };
