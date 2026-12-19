/** The audit trail (inventory §10). */
const audit = {
  'audit.title': 'Audit trail',
  'audit.description':
    'Every change to work items and to the configuration itself: who, when, and the value before and after. Visible to administrators and auditors.',
  'audit.entries.title': 'Entries',
  'audit.entries.description': 'Who changed what, when, with the value before and after.',

  'audit.search.label': 'Search by user, record or reference',
  'audit.search.placeholder': 'For example: a name or {prefix}-7',
  'audit.action.label': 'Action',
  'audit.action.all': 'All actions',
  // Labels for actions the API records, keyed by a slug of the stored text
  // (`actionSlug`). An action without a label here shows its stored text.
  'audit.actions.admin-invited': 'Administrator invited',
  'audit.actions.admin-invitation-resent': 'Administrator invitation resent',
  'audit.actions.signed-in-for-the-first-time': 'First sign-in',

  'audit.col.when': 'When',
  'audit.col.who': 'Who',
  'audit.col.action': 'Action and record',
  'audit.col.changes': 'Changes',
  'audit.who.system': 'System',
  'audit.backdated': 'Backdated',
  'audit.backdated.tip': 'The completion date entered is earlier than the day it was recorded.',
  'audit.reason': 'Reason: {reason}',
  'audit.show': 'Show changes',
  'audit.hide': 'Hide changes',
  'audit.diff.caption': 'Changes to {record}',
  'audit.diff.field': 'Field',
  'audit.diff.before': 'Before',
  'audit.diff.after': 'After',
  'audit.diff.empty': 'Empty',
  'audit.diff.removed': 'Removed',
  'audit.diff.none': 'No field values changed.',
  'audit.value.yes': 'Yes',
  'audit.value.no': 'No',

  'audit.loading': 'Loading the audit trail',
  'audit.error': 'The audit trail could not be loaded.',
  'audit.retry': 'Try again',
  'audit.empty.title': 'No entries found',
  'audit.empty.body': 'No entries match this search and action. Try fewer words or all actions.',
  'audit.paging.label': 'Audit trail pages',
  'audit.paging.showing': 'Showing {from} to {to} of {total}',
  'audit.paging.page': 'Page {page} of {pages}',
  'audit.paging.previous': 'Previous',
  'audit.paging.next': 'Next',
}

export default audit
