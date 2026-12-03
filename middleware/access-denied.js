// Browser page visits get a helpful page; programmatic requests retain their
// existing plain 403 response so clients do not receive unexpected HTML.
module.exports = function accessDenied(req, res) {
  const acceptsHtml = /(?:^|[,\s])text\/html(?:[;,\s]|$)/i.test(req.get('Accept') || '');
  if (req.method !== 'GET' || req.xhr || !acceptsHtml) return res.sendStatus(403);

  const destination = res.locals.demoUser ? '/admin'
    : res.locals.fieldUser ? '/field'
    : res.locals.viewerUser ? '/my-projects' : '/';
  return res.status(403).render('errors/access-denied', { title: 'Access restricted', destination, accessDeniedPage: true });
};
