using Microsoft.EntityFrameworkCore;
using project_tracker_madhu.DatabaseLayer.Context;
using project_tracker_madhu.Models.Entities;

namespace project_tracker_madhu.DatabaseLayer.Users;

public interface IUserRepository
{
    Task<List<User>> GetAllAsync();
    Task<User?> GetByIdAsync(long id);
    Task<bool> EmailExistsAsync(string email, long exceptUserId);
    Task<User> AddAsync(User user, IEnumerable<long> roleIds);
    Task UpdateAsync(User user, IEnumerable<long>? roleIds);
    Task<List<Role>> GetRolesAsync();
    Task<List<Permission>> GetPermissionsAsync();
    Task SetProjectPermissionAsync(ProjectPermission permission);
    Task ReplaceProjectPermissionsAsync(long userId, IEnumerable<ProjectPermission> permissions);
    Task<List<ProjectPermission>> GetProjectPermissionsAsync(long userId);
    Task<List<long>> GetResortIdsAsync(long userId);
    Task ReplaceResortAccessAsync(long userId, IEnumerable<long> resortIds);
    Task AssignToProjectAsync(long userId, long projectId, string? teamRole);
    Task RemoveFromProjectsExceptAsync(long userId, IEnumerable<long> keepProjectIds);
    Task<bool> DeleteAsync(long userId);
}

public class UserRepository : IUserRepository
{
    private readonly AppDbContext _db;
    public UserRepository(AppDbContext db) => _db = db;

    public Task<List<User>> GetAllAsync() =>
        _db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role).AsNoTracking().ToListAsync();

    public Task<User?> GetByIdAsync(long id) =>
        _db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role).FirstOrDefaultAsync(u => u.Id == id);

    public Task<bool> EmailExistsAsync(string email, long exceptUserId) =>
        _db.Users.AnyAsync(u => u.Id != exceptUserId && u.Email.ToLower() == email.ToLower());

    public async Task<User> AddAsync(User user, IEnumerable<long> roleIds)
    {
        _db.Users.Add(user);
        await _db.SaveChangesAsync();
        foreach (var roleId in roleIds.Distinct())
            _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = roleId });
        await _db.SaveChangesAsync();
        return user;
    }

    public async Task UpdateAsync(User user, IEnumerable<long>? roleIds)
    {
        _db.Users.Update(user);
        if (roleIds != null)
        {
            var existing = _db.UserRoles.Where(x => x.UserId == user.Id);
            _db.UserRoles.RemoveRange(existing);
            foreach (var roleId in roleIds.Distinct())
                _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = roleId });
        }
        await _db.SaveChangesAsync();
    }

    // Removes the user with their access links (roles, permissions, resorts, project membership).
    // Throws InvalidOperationException if other records (tasks, costs, audit, ...) still reference the user.
    public async Task<bool> DeleteAsync(long userId)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user == null) return false;
        await using var tx = await _db.Database.BeginTransactionAsync();
        try
        {
            _db.UserRoles.RemoveRange(_db.UserRoles.Where(x => x.UserId == userId));
            _db.ProjectPermissions.RemoveRange(_db.ProjectPermissions.Where(x => x.UserId == userId));
            _db.UserResorts.RemoveRange(_db.UserResorts.Where(x => x.UserId == userId));
            _db.ProjectUsers.RemoveRange(_db.ProjectUsers.Where(x => x.UserId == userId));
            _db.Users.Remove(user);
            await _db.SaveChangesAsync();
            await tx.CommitAsync();
            return true;
        }
        catch (DbUpdateException)
        {
            await tx.RollbackAsync();
            _db.ChangeTracker.Clear();
            throw new InvalidOperationException(
                "This user is linked to existing records (tasks, costs, reports, audit history, ...) and cannot be deleted. Mark the user Inactive instead.");
        }
    }

    public Task<List<Role>> GetRolesAsync() => _db.Roles.AsNoTracking().ToListAsync();
    public Task<List<Permission>> GetPermissionsAsync() => _db.Permissions.AsNoTracking().ToListAsync();

    public async Task SetProjectPermissionAsync(ProjectPermission permission)
    {
        var existing = await _db.ProjectPermissions.FirstOrDefaultAsync(p =>
            p.ProjectId == permission.ProjectId && p.ResortId == permission.ResortId && p.UserId == permission.UserId && p.Module == permission.Module);
        if (existing == null)
            _db.ProjectPermissions.Add(permission);
        else
        {
            existing.ProjectId = permission.ProjectId;
            existing.ResortId = permission.ResortId;
            existing.CanView = permission.CanView;
            existing.CanEdit = permission.CanEdit;
            existing.CanUpdate = permission.CanUpdate;
            existing.CanDelete = permission.CanDelete;
            existing.FieldPermissionsJson = permission.FieldPermissionsJson;
        }
        await _db.SaveChangesAsync();
    }

    public async Task ReplaceProjectPermissionsAsync(long userId, IEnumerable<ProjectPermission> permissions)
    {
        var existing = _db.ProjectPermissions.Where(p => p.UserId == userId);
        _db.ProjectPermissions.RemoveRange(existing);
        foreach (var p in permissions)
        {
            p.UserId = userId;
            if (p.CanView || p.CanEdit || p.CanUpdate || p.CanDelete || !string.IsNullOrWhiteSpace(p.FieldPermissionsJson))
                _db.ProjectPermissions.Add(p);
        }
        await _db.SaveChangesAsync();
    }

    public Task<List<ProjectPermission>> GetProjectPermissionsAsync(long userId) =>
        _db.ProjectPermissions.Where(p => p.UserId == userId).AsNoTracking().ToListAsync();

    public Task<List<long>> GetResortIdsAsync(long userId) =>
        _db.UserResorts.Where(x => x.UserId == userId).Select(x => x.ResortId).ToListAsync();

    public async Task ReplaceResortAccessAsync(long userId, IEnumerable<long> resortIds)
    {
        var existing = await _db.UserResorts.Where(x => x.UserId == userId).ToListAsync();
        _db.UserResorts.RemoveRange(existing);
        var existingResortIds = await _db.Resorts.Where(r => resortIds.Contains(r.Id)).Select(r => r.Id).Distinct().ToListAsync();
        foreach (var resortId in existingResortIds)
            _db.UserResorts.Add(new UserResort { UserId = userId, ResortId = resortId });
        await _db.SaveChangesAsync();
    }

    public async Task AssignToProjectAsync(long userId, long projectId, string? teamRole)
    {
        if (!await _db.ProjectUsers.AnyAsync(pu => pu.ProjectId == projectId && pu.UserId == userId))
        {
            _db.ProjectUsers.Add(new ProjectUser { ProjectId = projectId, UserId = userId, TeamRole = teamRole });
            await _db.SaveChangesAsync();
        }
    }

    public async Task RemoveFromProjectsExceptAsync(long userId, IEnumerable<long> keepProjectIds)
    {
        var keep = keepProjectIds.Distinct().ToHashSet();
        var extra = await _db.ProjectUsers.Where(pu => pu.UserId == userId && !keep.Contains(pu.ProjectId)).ToListAsync();
        if (extra.Count == 0) return;
        _db.ProjectUsers.RemoveRange(extra);
        await _db.SaveChangesAsync();
    }
}
