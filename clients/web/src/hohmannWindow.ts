export interface HohmannWindowSearchOptions {
  startTime: number;
  searchDurationSeconds: number;
  stepSeconds: number;
}

export interface PhaseAssessment {
  phaseAngleErrorRadians: number;
}

export interface HohmannWindowSearchResult<TAssessment extends PhaseAssessment> {
  departureTime: number;
  assessment: TAssessment;
}

const MAX_SEARCH_INTERVALS = 100_000;

function assertFinite(name: string, value: number): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be finite`);
  }
}

export function searchClosestHohmannWindow<TAssessment extends PhaseAssessment>(
  options: HohmannWindowSearchOptions,
  assessAtTime: (departureTime: number) => TAssessment
): HohmannWindowSearchResult<TAssessment> {
  assertFinite("startTime", options.startTime);
  assertFinite("searchDurationSeconds", options.searchDurationSeconds);
  assertFinite("stepSeconds", options.stepSeconds);
  if (options.searchDurationSeconds < 0) {
    throw new Error("searchDurationSeconds must be non-negative");
  }
  if (options.stepSeconds <= 0) {
    throw new Error("stepSeconds must be positive");
  }

  const wholeIntervals = Math.floor(options.searchDurationSeconds / options.stepSeconds);
  if (wholeIntervals > MAX_SEARCH_INTERVALS) {
    throw new Error(`Hohmann window search exceeds the ${MAX_SEARCH_INTERVALS}-interval safety limit`);
  }

  const assessCandidate = (departureTime: number): TAssessment => {
    const assessment = assessAtTime(departureTime);
    if (!Number.isFinite(assessment.phaseAngleErrorRadians)) {
      throw new Error("Hohmann window assessment must provide a finite phase angle error");
    }
    return assessment;
  };

  let bestDepartureTime = options.startTime;
  let bestAssessment = assessCandidate(bestDepartureTime);

  for (let interval = 1; interval <= wholeIntervals; interval += 1) {
    const departureTime = options.startTime + interval * options.stepSeconds;
    const assessment = assessCandidate(departureTime);
    if (Math.abs(assessment.phaseAngleErrorRadians) < Math.abs(bestAssessment.phaseAngleErrorRadians)) {
      bestDepartureTime = departureTime;
      bestAssessment = assessment;
    }
  }

  const searchedSeconds = wholeIntervals * options.stepSeconds;
  if (searchedSeconds < options.searchDurationSeconds) {
    const departureTime = options.startTime + options.searchDurationSeconds;
    const assessment = assessCandidate(departureTime);
    if (Math.abs(assessment.phaseAngleErrorRadians) < Math.abs(bestAssessment.phaseAngleErrorRadians)) {
      bestDepartureTime = departureTime;
      bestAssessment = assessment;
    }
  }

  return {
    departureTime: bestDepartureTime,
    assessment: bestAssessment
  };
}
