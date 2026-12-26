const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');
const pool = require('../config/db');

/**
 * Read student rooms from LTC Rooms Availability.xlsx
 */
const getRoomsFromExcel = () => {
  let xlsxPath = path.join(__dirname, '..', '..', 'LTC Rooms Availability.xlsx');
  if (!fs.existsSync(xlsxPath)) {
    xlsxPath = path.join(__dirname, '..', 'LTC Rooms Availability.xlsx');
  }
  if (!fs.existsSync(xlsxPath)) {
    xlsxPath = path.join(__dirname, 'LTC Rooms Availability.xlsx');
  }
  if (!fs.existsSync(xlsxPath)) {
    throw new Error('LTC Rooms Availability.xlsx file not found.');
  }

  const workbook = XLSX.readFile(xlsxPath);
  const sheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

  const sinhgadRooms = [];
  const pratapgadRooms = [];
  let currentFloor = '';

  for (let i = 2; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;
    if (row[0]) currentFloor = String(row[0]).trim();

    // Sinhgad room
    if (row[1] && String(row[1]).trim() !== 'Room No') {
      const roomNo = String(row[1]).trim();
      const allottedTo = row[2] ? String(row[2]).trim() : '';
      const capacity = parseInt(row[3]) || 0;
      sinhgadRooms.push({ building: 'Sinhgad', floor: currentFloor, roomNo, allottedTo, capacity, room: `Sinhgad-${roomNo}` });
    }

    // Pratapgad room
    if (row[5] && String(row[5]).trim() !== 'Room No') {
      const roomNo = String(row[5]).trim();
      const allottedTo = row[6] ? String(row[6]).trim() : '';
      const capacity = parseInt(row[7]) || 0;
      pratapgadRooms.push({ building: 'Pratapgad', floor: currentFloor, roomNo, allottedTo, capacity, room: `Pratapgad-${roomNo}` });
    }
  }

  const studentRooms = [...sinhgadRooms, ...pratapgadRooms].filter(r => r.allottedTo.toLowerCase() !== 'faculty');
  return { all: studentRooms, sinhgad: sinhgadRooms, pratapgad: pratapgadRooms };
};

/**
 * Fetch list of rooms with remaining capacity for a given batch.
 */
const getAvailableRoomsForBatch = async (batchId, gender = null) => {
  const { all: studentRooms } = getRoomsFromExcel();

  const occupiedRes = await pool.query(
    `SELECT room, COUNT(*)::int as occupied 
     FROM batch_students 
     WHERE batch_id = $1 AND room IS NOT NULL AND TRIM(LOWER(room)) != 'overfilled' 
     GROUP BY room`,
    [batchId]
  );

  const occupiedMap = {};
  occupiedRes.rows.forEach(r => {
    occupiedMap[r.room] = r.occupied;
  });

  // Fetch unavailable rooms for this batch to exclude them from the manual room selection list
  let unavailableSet = new Set();
  try {
    const batchRes = await pool.query(
      `SELECT unavailable_rooms FROM batches WHERE id = $1`,
      [batchId]
    );
    const rawUnavailable = (batchRes.rows[0]?.unavailable_rooms || []);
    unavailableSet = new Set(
      rawUnavailable.map(r => String(r).trim().toLowerCase())
    );
  } catch (err) {
    console.warn('Could not fetch batch unavailable rooms in getAvailableRoomsForBatch:', err.message);
  }

  const isRoomUnavailable = (roomNo, building, room) => {
    const rNo = String(roomNo || '').trim().toLowerCase();
    const bName = String(building || '').trim().toLowerCase();
    const fullRoom = String(room || `${bName}-${rNo}`).trim().toLowerCase();
    const combined = `${bName}-${rNo}`.toLowerCase();
    return unavailableSet.has(rNo) || unavailableSet.has(combined) || unavailableSet.has(fullRoom);
  };

  const availableRooms = studentRooms
    .filter(r => !isRoomUnavailable(r.roomNo, r.building, r.room))
    .map(r => {
      const occupied = occupiedMap[r.room] || 0;
      const available = Math.max(0, r.capacity - occupied);
      return {
        building: r.building,
        floor: r.floor,
        roomNo: r.roomNo,
        room: r.room,
        capacity: r.capacity,
        occupied,
        available
      };
    })
    .filter(r => r.available > 0);

  if (gender) {
    const g = String(gender).trim().toLowerCase();
    const isFemale = g === 'female' || g === 'f';
    const targetBuilding = isFemale ? 'Pratapgad' : 'Sinhgad';

    // STRICT PERMANENT RESIDENTIAL ALLOCATION:
    // Female students are allocated exclusively to Pratapgad rooms.
    // Male students are allocated exclusively to Sinhgad rooms.
    return availableRooms
      .filter(r => (r.building || '').toLowerCase() === targetBuilding.toLowerCase())
      .sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
  } else {
    availableRooms.sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
  }

  return availableRooms;
};

/**
 * Validate selected room for a batch with strict building-gender enforcement.
 * - Pratapgad: Female students ONLY
 * - Sinhgad: Male students ONLY
 */
const validateRoomAssignment = async (batchId, roomName, gender = null) => {
  if (!roomName || typeof roomName !== 'string' || !roomName.trim()) {
    return { valid: false, error: 'Room name is required and cannot be empty.' };
  }

  const formattedRoom = roomName.trim();
  if (formattedRoom.toLowerCase() === 'overfilled') {
    return { valid: false, error: 'Please enter a valid room assignment, not Overfilled.' };
  }

  if (formattedRoom.length > 50) {
    return { valid: false, error: 'Room name must be 50 characters or less.' };
  }

  let matchedRoom = null;
  try {
    const { all: studentRooms } = getRoomsFromExcel();
    matchedRoom = studentRooms.find(r => r.room.toLowerCase() === formattedRoom.toLowerCase());
  } catch (err) {
    // fallback if excel error
  }

  const building = matchedRoom?.building || (formattedRoom.toLowerCase().startsWith('pratapgad') ? 'Pratapgad' : (formattedRoom.toLowerCase().startsWith('sinhgad') ? 'Sinhgad' : null));

  if (gender && building) {
    const g = String(gender).trim().toLowerCase();
    const isFemale = g === 'female' || g === 'f';
    if (isFemale && building.toLowerCase() !== 'pratapgad') {
      return {
        valid: false,
        error: `Building allocation rule violation: Female students can ONLY be allocated to Pratapgad rooms (attempted: "${formattedRoom}").`
      };
    }
    if (!isFemale && building.toLowerCase() !== 'sinhgad') {
      return {
        valid: false,
        error: `Building allocation rule violation: Male students can ONLY be allocated to Sinhgad rooms (attempted: "${formattedRoom}").`
      };
    }
  }

  if (matchedRoom) {
    return { valid: true, room: matchedRoom.room, building: matchedRoom.building };
  }

  return { valid: true, room: formattedRoom, building };
};

module.exports = {
  getRoomsFromExcel,
  getAvailableRoomsForBatch,
  validateRoomAssignment
};
