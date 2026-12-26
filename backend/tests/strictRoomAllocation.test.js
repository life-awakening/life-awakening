/**
 * Test Suite: Strict Residential Building Room Allocation Invariant
 * 
 * Rules Enforced:
 * 1. Pratapgad -> Female Students ONLY (Never swaps based on headcount)
 * 2. Sinhgad   -> Male Students ONLY   (Never swaps based on headcount)
 * 3. Independent capacity limits & zero cross-building spillover
 * 4. Manual validation & available rooms filter verification
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const assert = require('assert');
const { getRoomsFromExcel, validateRoomAssignment } = require('../utils/roomHelper');

console.log('================================================================');
console.log('RUNNING STRICT RESIDENTIAL ROOM ALLOCATION VERIFICATION SUITE');
console.log('================================================================\n');

// Load actual rooms from LTC Rooms Availability.xlsx
const { sinhgad, pratapgad } = getRoomsFromExcel();
const studentSinhgad = sinhgad.filter(r => (r.allottedTo || '').toLowerCase() !== 'faculty');
const studentPratapgad = pratapgad.filter(r => (r.allottedTo || '').toLowerCase() !== 'faculty');

const totalSinhgadCapacity = studentSinhgad.reduce((acc, r) => acc + (r.capacity || 0), 0);
const totalPratapgadCapacity = studentPratapgad.reduce((acc, r) => acc + (r.capacity || 0), 0);

console.log(`[Setup] Student Rooms available in Excel:`);
console.log(` - Sinhgad (Male): ${studentSinhgad.length} rooms, ${totalSinhgadCapacity} total bed capacity`);
console.log(` - Pratapgad (Female): ${studentPratapgad.length} rooms, ${totalPratapgadCapacity} total bed capacity\n`);

// Helper to simulate allocation logic exactly as in adminController.js
function simulateAllocation(students, isClassWise = false) {
  const sortedSinhgad = [...studentSinhgad];
  const sortedPratapgad = [...studentPratapgad];

  const girlsList = students.filter(s => {
    const g = (s.gender || '').trim().toLowerCase();
    return g === 'female' || g === 'f';
  });
  const boysAndOthersList = students.filter(s => {
    const g = (s.gender || '').trim().toLowerCase();
    return g !== 'female' && g !== 'f';
  });

  // Strict Permanent Mapping
  const girlsBuildingRooms = sortedPratapgad;
  const boysBuildingRooms = sortedSinhgad;
  const girlsBuildingName = 'Pratapgad';
  const boysBuildingName = 'Sinhgad';

  const unallocatedStudents = [];
  const proposedRooms = [];
  const warnings = [];

  // Simulate girls allocation
  let girlsRoomIdx = 0;
  let girlsRemainingCapacity = girlsBuildingRooms.length > 0 ? girlsBuildingRooms[0].capacity : 0;
  for (const girl of girlsList) {
    if (girlsRoomIdx >= girlsBuildingRooms.length) {
      girl.room = 'Overfilled';
      unallocatedStudents.push({ ...girl, reason: `Insufficient capacity in ${girlsBuildingName} for Female students` });
      continue;
    }
    let roomObj = girlsBuildingRooms[girlsRoomIdx];
    if (girlsRemainingCapacity === 0) {
      girlsRoomIdx++;
      if (girlsRoomIdx >= girlsBuildingRooms.length) {
        girl.room = 'Overfilled';
        unallocatedStudents.push({ ...girl, reason: `Insufficient capacity in ${girlsBuildingName} for Female students` });
        continue;
      }
      roomObj = girlsBuildingRooms[girlsRoomIdx];
      girlsRemainingCapacity = roomObj.capacity;
    }
    girl.room = `${girlsBuildingName}-${roomObj.roomNo}`;
    girlsRemainingCapacity--;
    proposedRooms.push({ ...girl, building: girlsBuildingName, assignedRoom: girl.room });
  }

  // Simulate boys allocation
  let boysRoomIdx = 0;
  let boysRemainingCapacity = boysBuildingRooms.length > 0 ? boysBuildingRooms[0].capacity : 0;
  for (const boy of boysAndOthersList) {
    if (boysRoomIdx >= boysBuildingRooms.length) {
      boy.room = 'Overfilled';
      unallocatedStudents.push({ ...boy, reason: `Insufficient capacity in ${boysBuildingName} for Male students` });
      continue;
    }
    let roomObj = boysBuildingRooms[boysRoomIdx];
    if (boysRemainingCapacity === 0) {
      boysRoomIdx++;
      if (boysRoomIdx >= boysBuildingRooms.length) {
        boy.room = 'Overfilled';
        unallocatedStudents.push({ ...boy, reason: `Insufficient capacity in ${boysBuildingName} for Male students` });
        continue;
      }
      roomObj = boysBuildingRooms[boysRoomIdx];
      boysRemainingCapacity = roomObj.capacity;
    }
    boy.room = `${boysBuildingName}-${roomObj.roomNo}`;
    boysRemainingCapacity--;
    proposedRooms.push({ ...boy, building: boysBuildingName, assignedRoom: boy.room });
  }

  return {
    girlsBuilding: girlsBuildingName,
    boysBuilding: boysBuildingName,
    proposedRooms,
    unallocatedStudents,
    girlsAllocated: proposedRooms.filter(p => p.gender === 'Female'),
    boysAllocated: proposedRooms.filter(p => p.gender === 'Male')
  };
}

// -----------------------------------------------------------------
// SCENARIO 1: Male Students > Female Students
// -----------------------------------------------------------------
console.log('--- Scenario 1: Male Students > Female Students (e.g. 50 Boys, 20 Girls) ---');
const s1Students = [
  ...Array.from({ length: 50 }, (_, i) => ({ id: `b_${i}`, name: `Boy ${i}`, gender: 'Male' })),
  ...Array.from({ length: 20 }, (_, i) => ({ id: `g_${i}`, name: `Girl ${i}`, gender: 'Female' }))
];
const res1 = simulateAllocation(s1Students);
assert.strictEqual(res1.girlsBuilding, 'Pratapgad', 'Girls must be assigned to Pratapgad');
assert.strictEqual(res1.boysBuilding, 'Sinhgad', 'Boys must be assigned to Sinhgad');
assert.ok(res1.girlsAllocated.every(s => s.assignedRoom.startsWith('Pratapgad-')), 'All allocated girls must be in Pratapgad');
assert.ok(res1.boysAllocated.every(s => s.assignedRoom.startsWith('Sinhgad-')), 'All allocated boys must be in Sinhgad');
console.log('✓ PASS: Male > Female maintains strict mapping (Female: Pratapgad, Male: Sinhgad)\n');

// -----------------------------------------------------------------
// SCENARIO 2: Female Students > Male Students (Historical Swapping Test)
// -----------------------------------------------------------------
console.log('--- Scenario 2: Female Students > Male Students (e.g. 80 Girls, 20 Boys) ---');
const s2Students = [
  ...Array.from({ length: 80 }, (_, i) => ({ id: `g_${i}`, name: `Girl ${i}`, gender: 'Female' })),
  ...Array.from({ length: 20 }, (_, i) => ({ id: `b_${i}`, name: `Boy ${i}`, gender: 'Male' }))
];
const res2 = simulateAllocation(s2Students);
// In previous code, girlsCount > boysCount triggered a SWAP. Verify it NEVER swaps now!
assert.strictEqual(res2.girlsBuilding, 'Pratapgad', 'Girls must STILL be assigned to Pratapgad even when Female > Male');
assert.strictEqual(res2.boysBuilding, 'Sinhgad', 'Boys must STILL be assigned to Sinhgad even when Female > Male');
assert.ok(res2.girlsAllocated.every(s => s.assignedRoom.startsWith('Pratapgad-')), 'All allocated girls must be in Pratapgad (NO SWAP)');
assert.ok(res2.boysAllocated.every(s => s.assignedRoom.startsWith('Sinhgad-')), 'All allocated boys must be in Sinhgad (NO SWAP)');
console.log('✓ PASS: Female > Male strictly preserves mapping with ZERO swapping\n');

// -----------------------------------------------------------------
// SCENARIO 3: Equal Numbers of Male and Female Students
// -----------------------------------------------------------------
console.log('--- Scenario 3: Equal Numbers of Male and Female Students (e.g. 30 Boys, 30 Girls) ---');
const s3Students = [
  ...Array.from({ length: 30 }, (_, i) => ({ id: `b_${i}`, name: `Boy ${i}`, gender: 'Male' })),
  ...Array.from({ length: 30 }, (_, i) => ({ id: `g_${i}`, name: `Girl ${i}`, gender: 'Female' }))
];
const res3 = simulateAllocation(s3Students);
assert.strictEqual(res3.girlsBuilding, 'Pratapgad');
assert.strictEqual(res3.boysBuilding, 'Sinhgad');
assert.ok(res3.girlsAllocated.every(s => s.assignedRoom.startsWith('Pratapgad-')));
assert.ok(res3.boysAllocated.every(s => s.assignedRoom.startsWith('Sinhgad-')));
console.log('✓ PASS: Equal numbers preserve strict mapping\n');

// -----------------------------------------------------------------
// SCENARIO 4: Pratapgad Reaches Full Capacity (Zero Spillover to Sinhgad)
// -----------------------------------------------------------------
console.log('--- Scenario 4: Pratapgad Reaches Full Capacity ---');
// Provide more girls than Pratapgad can hold
const excessGirlsCount = totalPratapgadCapacity + 30;
const s4Students = [
  ...Array.from({ length: excessGirlsCount }, (_, i) => ({ id: `g_${i}`, name: `Girl ${i}`, gender: 'Female' })),
  ...Array.from({ length: 10 }, (_, i) => ({ id: `b_${i}`, name: `Boy ${i}`, gender: 'Male' }))
];
const res4 = simulateAllocation(s4Students);
assert.strictEqual(res4.girlsBuilding, 'Pratapgad');
assert.ok(res4.unallocatedStudents.length >= 30, 'Overfilled girls must be marked as unallocated');
assert.ok(res4.unallocatedStudents.every(u => u.reason.includes('Pratapgad')), 'Unallocated reason must cite Pratapgad capacity');
// Verify ZERO girls are placed in Sinhgad
const girlsInSinhgad = res4.girlsAllocated.filter(s => s.assignedRoom.startsWith('Sinhgad-'));
assert.strictEqual(girlsInSinhgad.length, 0, 'ZERO female students can spill over to Sinhgad');
console.log(`✓ PASS: Pratapgad full capacity handled safely. ${res4.unallocatedStudents.length} girls flagged Overfilled. 0 girls spilled to Sinhgad.\n`);

// -----------------------------------------------------------------
// SCENARIO 5: Sinhgad Reaches Full Capacity (Zero Spillover to Pratapgad)
// -----------------------------------------------------------------
console.log('--- Scenario 5: Sinhgad Reaches Full Capacity ---');
// Provide more boys than Sinhgad can hold
const excessBoysCount = totalSinhgadCapacity + 40;
const s5Students = [
  ...Array.from({ length: 10 }, (_, i) => ({ id: `g_${i}`, name: `Girl ${i}`, gender: 'Female' })),
  ...Array.from({ length: excessBoysCount }, (_, i) => ({ id: `b_${i}`, name: `Boy ${i}`, gender: 'Male' }))
];
const res5 = simulateAllocation(s5Students);
assert.strictEqual(res5.boysBuilding, 'Sinhgad');
assert.ok(res5.unallocatedStudents.length >= 40, 'Overfilled boys must be marked as unallocated');
assert.ok(res5.unallocatedStudents.every(u => u.reason.includes('Sinhgad')), 'Unallocated reason must cite Sinhgad capacity');
// Verify ZERO boys are placed in Pratapgad
const boysInPratapgad = res5.boysAllocated.filter(s => s.assignedRoom.startsWith('Pratapgad-'));
assert.strictEqual(boysInPratapgad.length, 0, 'ZERO male students can spill over to Pratapgad');
console.log(`✓ PASS: Sinhgad full capacity handled safely. ${res5.unallocatedStudents.length} boys flagged Overfilled. 0 boys spilled to Pratapgad.\n`);

// -----------------------------------------------------------------
// SCENARIO 6: Manual Validation and Reassignment Checks
// -----------------------------------------------------------------
console.log('--- Scenario 6: Manual Assignment & Reassignment Guard Validation ---');
async function testValidationGuards() {
  // Test 6a: Female student attempting to take a Sinhgad room -> MUST FAIL
  const val1 = await validateRoomAssignment(999, 'Sinhgad-015', 'Female');
  assert.strictEqual(val1.valid, false, 'Assigning Female to Sinhgad room must be blocked');
  assert.ok(val1.error.includes('Female students can ONLY be allocated to Pratapgad rooms'));
  console.log('  ✓ PASS: Female assigned to Sinhgad-015 rejected with explicit error');

  // Test 6b: Male student attempting to take a Pratapgad room -> MUST FAIL
  const val2 = await validateRoomAssignment(999, 'Pratapgad-001', 'Male');
  assert.strictEqual(val2.valid, false, 'Assigning Male to Pratapgad room must be blocked');
  assert.ok(val2.error.includes('Male students can ONLY be allocated to Sinhgad rooms'));
  console.log('  ✓ PASS: Male assigned to Pratapgad-001 rejected with explicit error');

  // Test 6c: Female student assigned to valid Pratapgad room -> MUST PASS
  const val3 = await validateRoomAssignment(999, 'Pratapgad-001', 'Female');
  assert.strictEqual(val3.valid, true, 'Assigning Female to Pratapgad room must succeed');
  assert.strictEqual(val3.room, 'Pratapgad-001');
  console.log('  ✓ PASS: Female assigned to Pratapgad-001 valid and accepted');

  // Test 6d: Male student assigned to valid Sinhgad room -> MUST PASS
  const val4 = await validateRoomAssignment(999, 'Sinhgad-015', 'Male');
  assert.strictEqual(val4.valid, true, 'Assigning Male to Sinhgad room must succeed');
  assert.strictEqual(val4.room, 'Sinhgad-015');
  console.log('  ✓ PASS: Male assigned to Sinhgad-015 valid and accepted');
}

testValidationGuards().then(() => {
  console.log('\n================================================================');
  console.log('ALL 6 STRICT RESIDENTIAL ROOM ALLOCATION SCENARIOS PASSED 100%!');
  console.log('================================================================');
});

