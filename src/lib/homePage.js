// Which Today page someone gets.
//
// The owner's view (organization numbers, each sales rep, last year) is for the company
// owner's login, and for an admin or office person the owner gave it to (Settings › Team ›
// Today page: Owner). Nobody else gets it, flips to it or previews it.
//   - an admin given it has it as their Today page
//   - an office person given it keeps their own office page and can flip to the owner's
//     view (the pill beside the greeting), as the owner can
// me: { id, role }; appRole: the app's role ('manager' for admin and office);
// asked: ?home= in the address; ownerView: the pill's remembered choice.
export function homeChoice({ me, appRole, homePages, ownerUserId, asked = null, ownerView = false }) {
  const id = me?.id, mine = id != null ? homePages?.[id] : ''
  const isOwner = id != null && id !== '' && (String(id) === String(ownerUserId || '') || (['admin', 'office'].includes(me?.role) && mine === 'owner'))
  const fallback = me?.role === 'office' ? 'office' : ''
  const given = appRole === 'manager' ? (mine || fallback) : ''
  const own = given === 'owner' && (!isOwner || me?.role === 'office') ? fallback : given
  const preview = appRole === 'manager' && asked && !(asked === 'owner' && !isOwner) ? asked : null
  const canFlip = isOwner && own !== 'owner' && !preview
  return { isOwner, own, preview, canFlip, picked: preview || (isOwner && ownerView && own !== 'owner' ? 'owner' : own) }
}
