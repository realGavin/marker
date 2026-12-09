import React, { createContext, useContext, useState, type ReactNode } from "react";
import { useAuth } from "../providers/auth";
import { PostVisitSheet } from "./PostVisitSheet";

type Course = { id: string; name: string };
type RatingOptions = { logOnSave?: boolean; onClose?: () => void };
type OpenCourseRating = (course: Course, options?: RatingOptions) => void;

const CourseRatingContext = createContext<OpenCourseRating>(() => {});

export function CourseRatingProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id;
  const [target, setTarget] = useState<(RatingOptions & { course: Course; userId: string }) | null>(null);

  const open: OpenCourseRating = (course, options) => {
    if (userId) setTarget({ course, userId, ...options });
  };

  return (
    <CourseRatingContext.Provider value={open}>
      {children}
      {target && target.userId === userId && (
        <PostVisitSheet
          key={target.course.id}
          placeId={target.course.id}
          courseName={target.course.name}
          logOnSave={target.logOnSave}
          onClose={() => {
            setTarget(null);
            target.onClose?.();
          }}
        />
      )}
    </CourseRatingContext.Provider>
  );
}

export function useOpenCourseRating() {
  return useContext(CourseRatingContext);
}
