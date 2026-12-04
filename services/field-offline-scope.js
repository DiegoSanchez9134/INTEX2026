// Keep the browser's offline work tied to the same identity used by reporting.
function fieldOfflineScope(req) {
  const verifiedId = Number(req.user?.user_id || req.session?.fieldUserId || req.session?.adminUserId);
  if (Number.isSafeInteger(verifiedId) && verifiedId > 0) return `user-${verifiedId}`;
  if (req.session?.demoAdmin && req.app.locals.localUserActorId) return `demo-${req.app.locals.localUserActorId}`;
  return null;
}
module.exports = { fieldOfflineScope };
