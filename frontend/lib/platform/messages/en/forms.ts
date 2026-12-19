/** Form framework copy: validation messages, the stepper, review and error summary. */
const forms = {
  // Validation (inventory §7 and §12.1). {label} is lower-cased.
  'forms.error.enter': 'Enter the {label}.',
  'forms.error.choose': 'Choose the {label}.',
  'forms.error.chooseDate': 'Choose a date for the {label}.',
  'forms.error.email': 'Enter an email address in the form name@company.com.',
  'forms.error.number': 'Enter a number.',
  'forms.error.min': 'Enter {n} or more.',
  'forms.error.max': 'Enter {n} or less.',
  'forms.error.dateMinToday': 'Choose today or a later date.',
  'forms.error.dateMaxToday': 'Choose today or an earlier date.',
  'forms.error.dateMin': 'Choose {date} or a later date.',
  'forms.error.dateMax': 'Choose {date} or an earlier date.',
  'forms.error.maxLength': 'Keep this to {n} characters or fewer.',
  'forms.error.colour': 'Enter a colour as # and six letters or digits, for example #0066FF.',

  // Layout
  'forms.part': '{title}, part {n}',

  // Fields
  'forms.optional': '(optional)',
  'forms.required': 'Required',
  'forms.select.placeholder': 'Choose one',
  'forms.yes': 'Yes',
  'forms.no': 'No',
  'forms.colour.hex': '{label} as a hex code',

  // Stepper, tabs and review
  'forms.steps.label': 'Steps',
  'forms.steps.done': 'Done',
  'forms.steps.attention': 'Needs attention',
  'forms.steps.current': 'Current step',
  'forms.tabs.label': 'Sections',
  'forms.next': 'Next: {section}',
  'forms.back': 'Back',
  'forms.cancel': 'Cancel',
  'forms.review.title': 'Review',
  'forms.review.intro': 'Check your answers before you save.',
  'forms.review.change': 'Change',
  'forms.review.changeSection': 'Change {section}',
  'forms.review.empty': 'Not given',

  // Error summary
  'forms.summary.count_one': 'One field needs attention.',
  'forms.summary.count_other': '{count} fields need attention.',
  'forms.summary.notSaved': 'Nothing has been saved yet.',
  'forms.summary.otherField': '{field}: {message}',
  'forms.summary.failed': 'Something went wrong. Try again.',
}

export default forms
