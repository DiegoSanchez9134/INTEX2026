-- Add education attendance counts and keep attendance within the assigned total.
ALTER TABLE field_report_detail
  ADD COLUMN students_assigned integer CHECK (students_assigned >= 0),
  ADD COLUMN students_attended integer CHECK (students_attended >= 0),
  ADD CONSTRAINT field_report_student_attendance_check
    CHECK (students_assigned IS NULL OR students_attended IS NULL OR students_attended <= students_assigned);
