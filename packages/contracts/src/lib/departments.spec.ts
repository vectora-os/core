// SPDX-License-Identifier: Apache-2.0
import {
  CreateDepartmentRequest,
  UpdateDepartmentRequest,
} from './departments.js';
import { CreateProjectRequest, UpdateProjectRequest } from './projects.js';

describe('department contracts', () => {
  it('a department key has the format of a project key', () => {
    expect(
      CreateDepartmentRequest.parse({ key: 'ENG', name: ' Engineering ' }),
    ).toEqual({ key: 'ENG', name: 'Engineering', description: '' });
    for (const key of ['eng', 'E', '1AB', '*']) {
      expect(
        CreateDepartmentRequest.safeParse({ key, name: 'x' }).success,
      ).toBe(false);
    }
  });

  it('updates need a version and something to change; the key never changes', () => {
    expect(
      UpdateDepartmentRequest.safeParse({ expectedVersion: 1 }).success,
    ).toBe(false);
    expect(UpdateDepartmentRequest.safeParse({ name: 'x' }).success).toBe(
      false,
    );
    expect(
      UpdateDepartmentRequest.safeParse({ key: 'OPS', expectedVersion: 1 })
        .success,
    ).toBe(false);
  });

  it('a project is created in a department, moved to one, or taken out with null', () => {
    expect(
      CreateProjectRequest.parse({ key: 'VX', name: 'x', departmentKey: 'ENG' })
        .departmentKey,
    ).toBe('ENG');
    for (const departmentKey of ['ENG', null]) {
      expect(
        UpdateProjectRequest.safeParse({ departmentKey, expectedVersion: 1 })
          .success,
      ).toBe(true);
    }
    expect(
      UpdateProjectRequest.safeParse({
        departmentKey: 'eng',
        expectedVersion: 1,
      }).success,
    ).toBe(false);
  });
});
