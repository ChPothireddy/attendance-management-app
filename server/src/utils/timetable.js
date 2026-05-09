const {
  Subject, FacultyBatchSection, TimetableEntry, SectionSubjectAssignment, Faculty, User, Department, College, Batch,
} = require('../models');

const TIMETABLE_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIMETABLE_SLOTS = ['09:00-09:50', '09:50-10:40', '10:40-11:30', '11:30-12:20', '01:30-02:20', '02:20-03:10'];
const NON_TEACHING_LABELS = ['Library', 'Tutorial', 'Mentoring', 'Sports', 'Placement Prep', 'Project Work', 'Seminar', 'Club Activity'];

function getNonTeachingLabel(dayOrder, slotIndex) {
  return NON_TEACHING_LABELS[(dayOrder * TIMETABLE_SLOTS.length + slotIndex) % NON_TEACHING_LABELS.length];
}

function getWeeklyClassTarget(subjectCount) {
  if (subjectCount <= 0) return 0;
  return Math.max(3, Math.min(4, Math.floor((TIMETABLE_DAYS.length * TIMETABLE_SLOTS.length) / subjectCount)));
}

async function getSectionSemesterSubjects(deptId, section) {
  const assigned = await SectionSubjectAssignment.find({
    section_id: section.section_id,
    semester: section.current_semester,
  });
  if (!assigned.length) return [];

  const assignedCodes = assigned.map((a) => a.subject_code);
  const subjects = await Subject.find({
    subject_code: { $in: assignedCodes },
    dept_id: deptId,
  });
  const byCode = {};
  subjects.forEach((s) => { byCode[s.subject_code] = s; });

  const ordered = [];
  const seen = new Set();
  for (const item of assigned) {
    const subject = byCode[item.subject_code];
    if (!subject || seen.has(subject.subject_code)) continue;
    ordered.push(subject);
    seen.add(subject.subject_code);
  }
  return ordered;
}

async function getSectionSubjectAllocations(section) {
  const allocations = await FacultyBatchSection.find({
    section_id: section.section_id,
    batch_id: section.batch_id,
  });
  const map = {};
  allocations.forEach((a) => { map[a.subject_code] = a; });
  return map;
}

async function validateSectionTimetableReadiness(section, deptId) {
  const subjects = await getSectionSemesterSubjects(deptId, section);
  if (!subjects.length) {
    return {
      ready: false, error: 'No subjects assigned for this section. Please assign subjects first.',
      subjects: [], allocations: {}, missing_subjects: [], weekly_class_target: 0,
    };
  }
  const allocationMap = await getSectionSubjectAllocations(section);
  const missing = subjects.filter((s) => !allocationMap[s.subject_code]).map((s) => s.subject_code);
  return {
    ready: missing.length === 0,
    error: missing.length ? 'Allocate faculty for all semester subjects before generating the timetable' : null,
    subjects, allocations: allocationMap, missing_subjects: missing,
    weekly_class_target: getWeeklyClassTarget(subjects.length),
  };
}

async function getBusyFacultySlots(excludeSectionId) {
  const query = excludeSectionId != null ? { section_id: { $ne: excludeSectionId } } : {};
  const entries = await TimetableEntry.find(query);
  const busy = {};
  entries.forEach((e) => {
    const key = `${e.day_order}_${e.slot_index}`;
    if (!busy[key]) busy[key] = new Set();
    busy[key].add(e.faculty_id);
  });
  return busy;
}

async function enrichTimetableEntries(entries) {
  for (const entry of entries) {
    const subject = await Subject.findOne({ subject_code: entry.subject_code });
    const faculty = await Faculty.findOne({ faculty_id: entry.faculty_id });
    const user = faculty ? await User.findOne({ user_id: faculty.user_id }) : null;
    entry.subject_name = subject ? subject.subject_name : null;
    entry.faculty_name = user ? user.name : null;
  }
  return entries;
}

function buildTimetableGrid(entries) {
  const entryMap = {};
  entries.forEach((e) => { entryMap[`${e.day_order}_${e.slot_index}`] = e; });
  const grid = [];
  for (let dayOrder = 0; dayOrder < TIMETABLE_DAYS.length; dayOrder++) {
    const row = { day_order: dayOrder, day_name: TIMETABLE_DAYS[dayOrder], slots: [] };
    for (let slotIndex = 0; slotIndex < TIMETABLE_SLOTS.length; slotIndex++) {
      const entry = entryMap[`${dayOrder}_${slotIndex}`];
      row.slots.push({
        day_order: dayOrder, day_name: TIMETABLE_DAYS[dayOrder],
        slot_index: slotIndex, slot_label: TIMETABLE_SLOTS[slotIndex],
        subject_code: entry ? entry.subject_code : null,
        subject_name: entry ? (entry.subject_name || null) : null,
        faculty_id: entry ? entry.faculty_id : null,
        faculty_name: entry ? (entry.faculty_name || null) : null,
        activity_label: entry ? null : getNonTeachingLabel(dayOrder, slotIndex),
      });
    }
    grid.push(row);
  }
  return grid;
}

function generateSectionTimetable(section, subjects, allocationMap, busySlots) {
  const weeklyTarget = getWeeklyClassTarget(subjects.length);
  const sessionTemplates = [];
  for (const subject of subjects) {
    const allocation = allocationMap[subject.subject_code];
    for (let i = 0; i < weeklyTarget; i++) {
      sessionTemplates.push({ subject_code: subject.subject_code, faculty_id: allocation.faculty_id });
    }
  }

  const facultyLoad = {};
  sessionTemplates.forEach((s) => { facultyLoad[s.faculty_id] = (facultyLoad[s.faculty_id] || 0) + 1; });
  sessionTemplates.sort((a, b) => {
    const diff = (facultyLoad[b.faculty_id] || 0) - (facultyLoad[a.faculty_id] || 0);
    return diff !== 0 ? diff : a.subject_code.localeCompare(b.subject_code);
  });

  const assignedSlots = {};
  const facultyDayUsage = {};
  const subjectDayUsage = {};
  const dayLoad = {};
  const maxDayLoad = Math.max(1, Math.ceil(sessionTemplates.length / TIMETABLE_DAYS.length));

  function getKey(...args) { return args.join('_'); }

  function candidateSlots(session) {
    const preferred = [];
    const fallback = [];
    for (let d = 0; d < TIMETABLE_DAYS.length; d++) {
      for (let s = 0; s < TIMETABLE_SLOTS.length; s++) {
        const slotKey = getKey(d, s);
        if (assignedSlots[slotKey]) continue;
        const busySet = busySlots[slotKey];
        if (busySet && busySet.has(session.faculty_id)) continue;
        if (s > 0) {
          const prev = assignedSlots[getKey(d, s - 1)];
          if (prev && prev.faculty_id === session.faculty_id) continue;
        }
        const sdUsage = subjectDayUsage[getKey(session.subject_code, d)] || 0;
        const fdUsage = facultyDayUsage[getKey(session.faculty_id, d)] || 0;
        const dl = dayLoad[d] || 0;
        const ranking = [dl >= maxDayLoad ? 1 : 0, sdUsage > 0 ? 1 : 0, fdUsage, dl, s];
        const item = { ranking, slotKey: [d, s] };
        if (sdUsage === 0) preferred.push(item); else fallback.push(item);
      }
    }
    const ordered = preferred.length ? preferred : fallback;
    ordered.sort((a, b) => {
      for (let i = 0; i < a.ranking.length; i++) {
        if (a.ranking[i] !== b.ranking[i]) return a.ranking[i] - b.ranking[i];
      }
      return 0;
    });
    return ordered.map((o) => o.slotKey);
  }

  function backtrack(index) {
    if (index === sessionTemplates.length) return true;
    const session = sessionTemplates[index];
    for (const [d, s] of candidateSlots(session)) {
      const slotKey = getKey(d, s);
      assignedSlots[slotKey] = session;
      const fdKey = getKey(session.faculty_id, d);
      const sdKey = getKey(session.subject_code, d);
      facultyDayUsage[fdKey] = (facultyDayUsage[fdKey] || 0) + 1;
      subjectDayUsage[sdKey] = (subjectDayUsage[sdKey] || 0) + 1;
      dayLoad[d] = (dayLoad[d] || 0) + 1;
      if (backtrack(index + 1)) return true;
      delete assignedSlots[slotKey];
      facultyDayUsage[fdKey]--;
      subjectDayUsage[sdKey]--;
      dayLoad[d]--;
    }
    return false;
  }

  if (!backtrack(0)) {
    throw new Error('Unable to generate a conflict-free timetable with the current faculty allocations');
  }

  const generatedEntries = [];
  const sortedKeys = Object.keys(assignedSlots).sort((a, b) => {
    const [ad, as_] = a.split('_').map(Number);
    const [bd, bs] = b.split('_').map(Number);
    return ad !== bd ? ad - bd : as_ - bs;
  });

  for (const key of sortedKeys) {
    const [d, s] = key.split('_').map(Number);
    const session = assignedSlots[key];
    generatedEntries.push({
      section_id: section.section_id,
      batch_id: section.batch_id,
      faculty_id: session.faculty_id,
      subject_code: session.subject_code,
      day_order: d,
      day_name: TIMETABLE_DAYS[d],
      slot_index: s,
      slot_label: TIMETABLE_SLOTS[s],
    });
  }
  return { entries: generatedEntries, weeklyTarget };
}

module.exports = {
  TIMETABLE_DAYS, TIMETABLE_SLOTS, NON_TEACHING_LABELS,
  getNonTeachingLabel, getWeeklyClassTarget,
  getSectionSemesterSubjects, getSectionSubjectAllocations,
  validateSectionTimetableReadiness, getBusyFacultySlots,
  enrichTimetableEntries, buildTimetableGrid,
  generateSectionTimetable,
};
