from ortools.sat.python import cp_model


def solve(jobs):
    model = cp_model.CpModel()
    solver = cp_model.CpSolver()
    return solver.Solve(model)
