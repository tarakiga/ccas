/** The step action dialogs (inventory §6.4): complete, skip, waiting, send back, reassign and reopen. */
const steps = {
  // Shared
  'steps.subtitle': '{ref} · {number} {step}',
  'steps.subtitlePlain': '{ref} · {step}',
  'steps.loading': 'Loading the step.',
  'steps.loadFailed': 'The step could not be loaded. Close this and try again.',
  'steps.close': 'Close',
  'steps.locked.generic': 'You cannot do this on this step now. The page shows its latest state.',
  'steps.locked.itemClosed': 'This item is no longer open.',
  'steps.error.forbidden': 'You can no longer do this. The page has been refreshed.',
  'steps.reason.max': 'Keep the reason to 1000 characters or fewer.',
  'steps.queue': 'the {role} queue',

  // Complete
  'steps.complete.title': 'Complete step',
  'steps.complete.cta': 'Complete step',
  'steps.complete.modeLabel': 'Complete or skip',
  'steps.complete.modeComplete': 'Complete it',
  'steps.complete.modeSkip': 'Skip with a reason',
  'steps.complete.section.fields': 'Fields',
  'steps.complete.section.confirm': 'Confirm',
  'steps.complete.doneOn': 'Date completed',
  'steps.complete.doneOnHint': 'More than a day back is flagged as backdated.',
  'steps.complete.delayReason': 'Reason for the delay',
  'steps.complete.onBehalfReason': 'Reason for completing on behalf',
  'steps.complete.onBehalfPlaceholder': 'For example: owner is travelling and confirmed by phone',
  'steps.complete.note': 'Notes',
  'steps.complete.notePlaceholder': 'Anything the next owner should know',
  'steps.complete.overdue_one': 'This step is {count} day past its target of {date}. Completing it stops the escalation.',
  'steps.complete.overdue_other': 'This step is {count} days past its target of {date}. Completing it stops the escalation.',
  'steps.complete.overdueNoDate_one': 'This step is {count} day past its target. Completing it stops the escalation.',
  'steps.complete.overdueNoDate_other': 'This step is {count} days past its target. Completing it stops the escalation.',
  'steps.complete.onBehalf':
    'You are completing this on behalf of {owner} ({role}, {department}). Your name, theirs and your reason go into the audit trail.',
  'steps.complete.onBehalfAlternate':
    'You are completing this on behalf of {owner} ({role}, alternate {alternate}, {department}). Your name, theirs and your reason go into the audit trail.',

  // Skip
  'steps.skip.info':
    'This step is optional. Skipping moves {ref} on to the next step. The skip, your name and your reason are recorded, and the step counts as skipped, not as on time or late.',
  'steps.skip.reason': 'Reason for skipping',
  'steps.skip.placeholder': 'For example: not selected for a random check',
  'steps.skip.cta': 'Skip this step',

  // Result of completing or skipping
  'steps.toast.next': '{step} can now start, owned by {owner}.',
  'steps.toast.nextMore_one': '{step} and {count} other step can now start.',
  'steps.toast.nextMore_other': '{step} and {count} other steps can now start.',
  'steps.toast.finished': '{ref} is finished.',
  'steps.toast.waitsForOthers': '{step} is done. The next step starts once the steps it waits for are complete too.',
  'steps.toast.skippedWaits': '{step} is skipped. The next step starts once the steps it waits for are complete too.',

  // Waiting
  'steps.waiting.title': 'Waiting on an external party',
  'steps.waiting.info':
    'Use this when the next move is not yours. Escalation pauses for this step only. The waiting days are counted and reported on their own, apart from your delay. After a set number of waiting days, escalation starts again by itself.',
  'steps.waiting.party': 'Who are you waiting on?',
  'steps.waiting.partyMissing': 'Choose who you are waiting on.',
  'steps.waiting.expected': 'When do you expect it?',
  'steps.waiting.expectedMissing': 'Choose a date for when you expect it.',
  'steps.waiting.note': 'Note',
  'steps.waiting.notePlaceholder': 'For example: quote requested by email',
  'steps.waiting.cta': 'Mark as waiting',
  'steps.waiting.done': '{step} is waiting on {party}. Escalation is paused for this step.',
  'steps.waiting.resumed': '{step} is no longer waiting. Escalation has resumed.',
  'steps.waiting.resumeFailed': 'Could not resume the step',

  // Send back
  'steps.sendBack.title': 'Send back to the previous owner',
  'steps.sendBack.warn':
    '{ref} goes back to "{step}", owned by {owner} in {department}. Your step closes until they complete theirs again. It is counted as rework against the step that let it through, and shows in Metrics.',
  'steps.sendBack.none': 'There is no earlier step to send this back to.',
  'steps.sendBack.reason': 'What needs to be put right?',
  'steps.sendBack.reasonMissing': 'Enter what needs to be put right.',
  'steps.sendBack.placeholder': 'For example: the declaration number does not match the bill of lading',
  'steps.sendBack.cta': 'Send back',
  'steps.sendBack.done': '{ref} went back to "{step}".',

  // Reassign
  'steps.reassign.title': 'Reassign step',
  'steps.reassign.locked': 'Only the head of {department} or an administrator can reassign this step.',
  'steps.reassign.now': 'Now with {owner} ({via}).',
  'steps.reassign.nowPlain': 'Now with {owner}.',
  'steps.reassign.nobody': 'Nobody owns this step now.',
  'steps.reassign.to': 'Give this step to',
  'steps.reassign.toMissing': 'Choose who to give this step to.',
  'steps.reassign.person': '{name} · {role}, {department}',
  'steps.reassign.hint': 'People in {department} are listed first. This changes the owner of this one step on {ref} only.',
  'steps.reassign.peopleFailed': 'The list of people could not be loaded. Close this and try again.',
  'steps.reassign.reason': 'Reason',
  'steps.reassign.placeholder': 'For example: on leave until next week',
  'steps.reassign.lateness_one':
    'Lateness follows who held the step. {owner} keeps the {count} day it has been late so far. The new owner is measured from today. The change, your name and your reason are recorded.',
  'steps.reassign.lateness_other':
    'Lateness follows who held the step. {owner} keeps the {count} days it has been late so far. The new owner is measured from today. The change, your name and your reason are recorded.',
  'steps.reassign.latenessNone':
    'Lateness follows who held the step. The new owner is measured from today. The change, your name and your reason are recorded.',
  'steps.reassign.cta': 'Reassign',
  'steps.reassign.done': '{step} is now with {owner}.',

  // Reopen
  'steps.reopen.title': 'Reopen a completed step',
  'steps.reopen.locked': 'Only the head of {department} or an administrator can reopen a completed step.',
  'steps.reopen.warn':
    'The step goes back to its owner as rework. Its first completion stays in the audit trail with its date. Steps after it that are already complete stay complete. Only a department head or an administrator can do this.',
  'steps.reopen.reason': 'Reason for reopening',
  'steps.reopen.placeholder': 'For example: the wrong duty amount was recorded',
  'steps.reopen.cta': 'Reopen step',
  'steps.reopen.done': '"{step}" is open again.',
}

export default steps
