import type { CountryFacetItem } from '@jobs/shell/jobs/data/featuresApi';
import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import { distinctSeniorities } from './facetCounts';
import {
  ALL_CONTRACT_TYPES,
  APPLICATION_CHANNEL_LABELS,
  CONTRACT_TYPE_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  WORK_MODE_OPTIONS,
  selectedEmploymentTypes,
  type JobApplicationChannel,
  type JobContractType,
  type JobEmploymentType,
  type JobsFilterState,
} from './jobsFilterConstants';

export function deriveJobFilterOptions({
  facets,
  filter,
  countryFacets,
  departments,
}: {
  facets: JobsPage['facets'];
  filter: JobsFilterState;
  countryFacets: CountryFacetItem[];
  departments: string[];
}) {
  const countryOptions = Array.from(
    new Map(
      [...(filter.country ? [{ country: filter.country, count: 0 }] : []), ...countryFacets].map(
        (c) => [c.country, c],
      ),
    ).values(),
  );
  const benefits = Array.from(new Set([...(facets?.benefits ?? []), ...filter.benefits])).sort();
  const seniorities = distinctSeniorities(
    facets?.seniorities ?? [],
    filter.seniority,
    facets?.counts?.seniorities,
  );
  const salaryCurrencies = Array.from(
    new Set([
      ...(facets?.salaryCurrencies ?? []),
      ...(filter.salaryCurrency ? [filter.salaryCurrency] : []),
    ]),
  ).sort();
  const industries = Array.from(
    new Set([...(facets?.industries ?? []), ...(filter.industry ? [filter.industry] : [])]),
  ).sort();
  const companySizes = Array.from(
    new Set([...(facets?.companySizes ?? []), ...(filter.companySize ? [filter.companySize] : [])]),
  ).sort();
  const employmentTypes = Array.from(
    new Set([...(facets?.employmentTypes ?? []), ...selectedEmploymentTypes(filter)]),
  )
    .filter((value): value is Exclude<JobEmploymentType, ''> => value in EMPLOYMENT_TYPE_LABELS)
    .sort();
  const contractTypes = Array.from(
    new Set([...(facets?.contractTypes ?? []), ...(filter.contractTypes ?? [])]),
  ).filter((value): value is JobContractType => value in CONTRACT_TYPE_LABELS);
  const contractTypeOptions: JobContractType[] =
    contractTypes.length > 0 ? contractTypes : [...ALL_CONTRACT_TYPES];
  const applicationChannels = Array.from(
    new Set([
      ...(facets?.applicationChannels ?? []),
      ...(filter.applicationChannel ? [filter.applicationChannel] : []),
    ]),
  )
    .filter(
      (value): value is Exclude<JobApplicationChannel, ''> => value in APPLICATION_CHANNEL_LABELS,
    )
    .sort();
  const departmentOptions = Array.from(
    new Set([
      ...(facets?.departments ?? []),
      ...departments,
      ...(filter.department ? [filter.department] : []),
    ]),
  ).sort();
  const availableWorkModes = new Set([
    ...(facets?.workModes ?? []),
    ...(filter.workMode ? [filter.workMode] : []),
  ]);
  // `remote=true` ("Remote only") narrows the work-mode facet to remote roles,
  // so offer every mode then, without counts — the same as the filter bar.
  const workModeOptions = filter.remoteOnly
    ? WORK_MODE_OPTIONS
    : WORK_MODE_OPTIONS.filter(
        ({ value }) =>
          value === '' || availableWorkModes.size === 0 || availableWorkModes.has(value),
      );

  return {
    countryOptions,
    benefits,
    seniorities,
    salaryCurrencies,
    industries,
    companySizes,
    employmentTypes,
    contractTypes: contractTypeOptions,
    applicationChannels,
    departmentOptions,
    workModeOptions,
  };
}
