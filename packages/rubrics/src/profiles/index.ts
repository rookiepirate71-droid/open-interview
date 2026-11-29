import { backendEngineerProfile } from "./backendEngineer";
import { forwardDeployedProfile } from "./forwardDeployed";
import { frontendEngineerProfile } from "./frontendEngineer";
import { generalProfile } from "./general";
import { mlEngineerProfile } from "./mlEngineer";

export const interviewProfiles = [
  backendEngineerProfile,
  forwardDeployedProfile,
  frontendEngineerProfile,
  mlEngineerProfile,
  generalProfile,
];

export function findProfile<T extends { id: string }>(
  profiles: readonly T[],
  id: string,
): T | undefined {
  return profiles.find((profile) => profile.id === id);
}