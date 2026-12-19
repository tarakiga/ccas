/** Insights: Metrics and Reports, and their charts. */
const metrics = {
  'metrics.loading': 'Loading metrics',
  'metrics.error': 'The metrics could not be loaded.',
  'metrics.retry': 'Try again',

  'metrics.title': 'Metrics',
  'metrics.description':
    'How long work takes and how often it finishes on target. Everyone in the organisation sees the same numbers.',

  'metrics.period.label': 'Period',
  'metrics.period.last8Weeks': 'Last 8 weeks',
  'metrics.period.lastQuarter': 'Last quarter',
  'metrics.period.thisYear': 'This year',
  'metrics.period.last30Days': 'Last 30 days',
  'metrics.period.last7Days': 'Last 7 days',
  'metrics.period.thisMonth': 'This month',
  'metrics.period.thisQuarter': 'This quarter',

  'metrics.noData': 'No data',
  'metrics.notSet': 'Not set',
  'metrics.percent': '{value}%',
  'metrics.count': '{count}',
  'metrics.daysValue_one': '{count} day',
  'metrics.daysValue_other': '{count} days',
  'metrics.decimalDays': '{value} days',
  'metrics.shortDays': '{value} d',

  'metrics.onTime.title': 'On-time rate, measured two ways',
  'metrics.onTime.sub':
    'Goal {goal}%. Neither counts automatic steps ({automatic} in this workflow) or optional steps that were skipped. A step is not late while it is marked as waiting on an external party.',
  'metrics.onTime.byStep.title': 'By step: is each owner keeping to target?',
  'metrics.onTime.byStep.definition': 'Counts as on time: a step completed on or before its target date.',
  'metrics.onTime.byStep.count_one':
    '{onTime} on time out of {count} step completed in the period, on {items} {itemWord}, less {skipped} skipped.',
  'metrics.onTime.byStep.count_other':
    '{onTime} on time out of {count} steps completed in the period, on {items} {itemWord}, less {skipped} skipped.',
  'metrics.onTime.byItem.title': 'By {item}: did the whole {item} run to plan?',
  'metrics.onTime.byItem.definition':
    'A {item} on which every measured step was completed on or before its target. One late step makes the {item} late, so this is always the lower number.',

  'metrics.deadline.title': 'Deadline for the whole {item}',
  'metrics.deadline.rule_one': 'Finish within {count} calendar day of the key date.',
  'metrics.deadline.rule_other': 'Finish within {count} calendar days of the key date.',
  'metrics.deadline.cost': 'Cost of delay starts on day {day}, at {money} a day.',
  'metrics.deadline.separate':
    'This is separate from step targets: a {item} can meet every step target and still miss its deadline.',
  'metrics.deadline.past': 'Open {items} past the deadline',
  'metrics.deadline.pastValue': '{count} of {total}',
  'metrics.deadline.daysPast': 'Days past the deadline in total',
  'metrics.deadline.costSoFar': 'Cost of delay so far',
  'metrics.deadline.reaching': 'Reaching the deadline in the next 3 days',
  'metrics.deadline.none':
    'This workspace has no deadline for the whole {item}, only step targets. An administrator can set one in Admin, On-time rules.',

  'metrics.keyDate.title': 'Changes to the key date, by department',
  'metrics.keyDate.description': 'Counted against the department holding the {item} when the date moved.',
  'metrics.keyDate.department': 'Department',
  'metrics.keyDate.changes': 'Changes',
  'metrics.keyDate.summary_one':
    '{count} change in total, {unlocked} of them after an administrator unlocked the limit.',
  'metrics.keyDate.summary_other':
    '{count} changes in total, {unlocked} of them after an administrator unlocked the limit.',
  'metrics.keyDate.atLimit_one': '{count} open {item} at the limit now.',
  'metrics.keyDate.atLimit_other': '{count} open {item} at the limit now.',
  'metrics.keyDate.empty': 'The key date has not been changed on any open {item}.',

  'metrics.waiting.title': 'Waiting on external parties',
  'metrics.waiting.description': 'Waiting days by reason, from the Waiting on list.',
  'metrics.waiting.reason': 'Reason',
  'metrics.waiting.days': 'Waiting days',
  'metrics.waiting.summary_one': '{count} open step waiting now, {days} waiting days in total.',
  'metrics.waiting.summary_other': '{count} open steps waiting now, {days} waiting days in total.',
  'metrics.waiting.passedCap_one': '{count} step passed the cap and went back into escalation.',
  'metrics.waiting.passedCap_other': '{count} steps passed the cap and went back into escalation.',
  'metrics.waiting.empty': 'No step is waiting on an external party.',

  'metrics.rework.title': 'Rework, reassignment and backdated entries',
  'metrics.rework.sub': 'Counted in the period.',
  'metrics.rework.sentBack': 'Steps sent back or reopened',
  'metrics.rework.sentBackHint': 'Rework.',
  'metrics.rework.reassigned': 'Steps reassigned',
  'metrics.rework.reassignedHint': 'Late days split by time held.',
  'metrics.rework.onBehalf': 'Completed on behalf of the owner',
  'metrics.rework.onBehalfHint': 'Someone else marked the step done.',
  'metrics.rework.backdated': 'Backdated completions',
  'metrics.rework.backdatedHint': 'Entered date more than 1 day before the system recorded it.',
  'metrics.rework.note':
    'When a step is reassigned, each person answers only for the days it was late while they held it. Every one of these entries is in the audit trail with a name and a reason.',

  'metrics.week': 'Week',
  'metrics.weekOf': 'Week of {date}',
  'metrics.thisWeek': 'This week',

  'metrics.cycle.title': 'Average cycle time',
  'metrics.cycle.description': 'Days from creation to the last step.',
  'metrics.cycle.value': 'Average cycle time',

  'metrics.onTimeTrend.title': 'On-time rate by step',
  'metrics.onTimeTrend.description':
    'Share of steps completed on or before their target, week by week. The dashed line is the goal.',
  'metrics.onTimeTrend.value': 'On-time rate',
  'metrics.onTimeTrend.goal': 'Goal {value}%',

  'metrics.delayed.title': 'Delayed steps by department',
  'metrics.delayed.description': 'Open steps past their target now.',
  'metrics.delayed.department': 'Department',
  'metrics.delayed.value': 'Delayed steps',
  'metrics.delayed.empty': 'No open step is past its target.',

  'metrics.status.title': 'Status distribution',
  'metrics.status.description': 'Open {items} now by status, and {items} completed in the period.',
  'metrics.status.status': 'Status',
  'metrics.status.count': 'Count',
  'metrics.status.total': 'Total',

  'metrics.avgDelay.title': 'Average delay by department',
  'metrics.avgDelay.description': 'Days over target, averaged over the late open steps only.',
  'metrics.avgDelay.department': 'Department',
  'metrics.avgDelay.value': 'Average delay',
  'metrics.avgDelay.empty': 'No open step is late.',

  'reports.loading': 'Loading the report',
  'reports.error': 'The report could not be loaded.',
  'reports.title': 'Reports',
  'reports.description': 'Period summaries you can export or hand to management.',
  'reports.export': 'Export as CSV',
  'reports.stats.label': 'Period summary',
  'reports.completed': 'Completed',
  'reports.completedSub': '{items} closed in the period.',
  'reports.cycle': 'Average cycle time',
  'reports.cycleDown': 'Down from {value} days in the week of {date}.',
  'reports.cycleUp': 'Up from {value} days in the week of {date}.',
  'reports.cycleSame': 'The same as in the week of {date}.',
  'reports.cycleSub': 'Days from creation to the last step.',
  'reports.onTime': 'On-time rate by step',
  'reports.onTimeSub': 'By {item}: {byItem}. Goal {goal}%.',
  'reports.cost': 'Estimated cost of delay',
  'reports.costSub_one': '{count} late day at {money} a day.',
  'reports.costSub_other': '{count} late days at {money} a day.',
  'reports.costNotSet': 'Set a cost per day late in Admin.',
  'reports.trend.title': 'Performance trend',
  'reports.trend.description': 'Average cycle time, week by week.',
  'reports.csv.filename': 'summary-{from}-to-{to}.csv',
  'reports.csv.measure': 'Measure',
  'reports.csv.value': 'Value',
  'reports.csv.period': 'Period',
  'reports.csv.from': 'From',
  'reports.csv.to': 'To',
  'reports.csv.branch': 'Branch',
  'reports.csv.lateDays': 'Late days',
  'reports.csv.byItem': 'On-time rate by {item}',
  'reports.csv.goal': 'Goal',
  'reports.exported': 'Summary exported as CSV.',
}

export default metrics
