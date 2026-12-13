package internal

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/gogu-x/ops/model"
)

func (a *AdminService) exchange(c *gin.Context) {
	r, err := centerRequest(c.Request.Context(), a.auth.base, "exchange", c.GetHeader("Authorization"), "")
	if err != nil {
		c.AbortWithStatus(401)
		return
	}
	c.JSON(200, r)
}
func (a *AdminService) me(c *gin.Context) {
	user := currentUser(c)
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": user})
}

func (a *AdminService) authMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		r, err := centerRequest(c.Request.Context(), a.auth.base, "verify", c.GetHeader("Authorization"), "")
		if err != nil || r.User.Disabled || r.User.ID == "" {
			c.AbortWithStatus(401)
			return
		}
		c.Set("user", r.User)
		c.Next()
	}
}

func requireRole(role string) gin.HandlerFunc {
	return func(c *gin.Context) {
		user := currentUser(c)
		if user.ID == "" || user.Role != role {
			c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "无权限"})
			c.Abort()
			return
		}
		c.Next()
	}
}

func requirePermission(permission string) gin.HandlerFunc {
	return func(c *gin.Context) {
		user := currentUser(c)
		if user.ID == "" || !user.HasPermission(permission) {
			c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "无权限"})
			c.Abort()
			return
		}
		c.Next()
	}
}

func requireAnyPermission(permissions ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		user := currentUser(c)
		for _, permission := range permissions {
			if user.HasPermission(permission) {
				c.Next()
				return
			}
		}
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "无权限"})
		c.Abort()
	}
}

func currentUser(c *gin.Context) model.User {
	value, _ := c.Get("user")
	user, _ := value.(model.User)
	return user
}
